import mongoose from "mongoose";
import { Checkout, Order } from "../models/order.model.js";
import { Product } from "../models/product.model.js";
import { User } from "../models/user.model.js";

export class CheckoutError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const fields = ["fullName", "streetAddress", "city", "state", "zipCode", "phoneNumber"];

function normalizeCart(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) {
    throw new CheckoutError("Provide between 1 and 100 cart items");
  }
  const quantities = new Map();
  for (const line of lines) {
    const id = line?.product?._id;
    if (
      typeof id !== "string" ||
      !/^[a-f\d]{24}$/i.test(id) ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1
    ) {
      throw new CheckoutError("Invalid product or quantity");
    }
    const key = id.toLowerCase();
    quantities.set(key, (quantities.get(key) ?? 0) + line.quantity);
  }
  return quantities;
}

async function snapshot(id, user, quantities, shippingAddress) {
  const products = await Product.find({ _id: { $in: [...quantities.keys()] } }).sort({ _id: 1 });
  if (products.length !== quantities.size) throw new CheckoutError("Product unavailable", 409);
  let subtotal = 0;
  const orderItems = products.map((product) => {
    const quantity = quantities.get(product.id);
    if (quantity > product.stock) throw new CheckoutError(`Insufficient stock for ${product.name}`, 409);
    subtotal += Math.round(product.price * 100) * quantity;
    return {
      product: product._id,
      name: product.name,
      quantity,
      price: product.price,
      image: product.images[0],
    };
  });
  const amount = subtotal + Math.round(subtotal * 0.08) + 1000;
  if (!Number.isSafeInteger(amount) || amount > 99999999) throw new CheckoutError("Invalid order total");

  // First request fixes the price and delivery details for this attempt.
  try {
    return await Checkout.create({
      _id: id,
      user: user._id,
      clerkId: user.clerkId,
      shippingAddress,
      orderItems,
      amount,
      totalPrice: amount / 100,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Checkout.findById(id);
  }
}

export async function startCheckout(stripe, user, payload, key) {
  if (!key || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw new CheckoutError("Invalid Idempotency-Key");
  const quantities = normalizeCart(payload?.cartItems);
  const address = {};
  for (const field of fields) {
    const value = payload?.shippingAddress?.[field];
    if (typeof value !== "string" || !value.trim() || value.length > 200)
      throw new CheckoutError("Invalid shipping address");
    address[field] = value.trim();
  }
  const id = `${user._id}:${key}`;
  const existing = await Checkout.findById(id);
  if (await Order.exists({ checkoutId: id })) throw new CheckoutError("Checkout already completed", 409);
  const checkout = existing ?? (await snapshot(id, user, quantities, address));
  if (
    !checkout ||
    checkout.orderItems.length !== quantities.size ||
    checkout.orderItems.some((line) => quantities.get(line.product.toString()) !== line.quantity) ||
    fields.some((field) => checkout.shippingAddress[field] !== address[field])
  ) {
    throw new CheckoutError("Checkout key already used with different details", 409);
  }
  if (checkout.intentId) return stripe.paymentIntents.retrieve(checkout.intentId);
  // Never create a new intent for an old attempt when a response may have been lost.
  if (Date.now() - checkout.createdAt.getTime() > 23 * 3600_000)
    throw new CheckoutError("Checkout expired", 409);

  let customer = user.stripeCustomerId;
  if (!customer) {
    const created = await stripe.customers.create(
      { email: user.email, name: user.name },
      { idempotencyKey: `customer:${user._id}` },
    );
    customer = created.id;
    await User.updateOne({ _id: user._id }, { $set: { stripeCustomerId: customer } });
  }
  const intent = await stripe.paymentIntents.create(
    {
      amount: checkout.amount,
      currency: "usd",
      customer,
      automatic_payment_methods: { enabled: true },
      metadata: { checkoutId: id },
    },
    { idempotencyKey: `checkout:${id}` },
  );
  await Checkout.updateOne({ _id: id }, { $set: { intentId: intent.id } });
  return intent;
}

// Accept already-issued intents from the previous version while their webhooks are in flight.
function legacyPurchase(intent) {
  const { orderItems, shippingAddress, userId, clerkId, totalPrice } = intent.metadata;
  const items = JSON.parse(orderItems);
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)
  ) {
    throw new Error("Invalid legacy line items");
  }
  return {
    intentId: intent.id,
    user: userId,
    clerkId,
    orderItems: items,
    shippingAddress: JSON.parse(shippingAddress),
    totalPrice: Number(totalPrice),
    amount: Math.round(Number(totalPrice) * 100),
  };
}

export async function fulfillPayment(intent) {
  const checkoutId = intent.metadata?.checkoutId;
  if (!checkoutId && !intent.metadata?.orderItems) return; // Unrelated to this store.
  const payment = { "paymentResult.id": intent.id };
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await Order.exists(payment).session(session)) return;
      const checkout = checkoutId
        ? await Checkout.findById(checkoutId).session(session)
        : legacyPurchase(intent);
      if (
        !checkout ||
        checkout.intentId !== intent.id ||
        intent.status !== "succeeded" ||
        intent.currency !== "usd" ||
        intent.amount_received !== checkout.amount
      ) {
        throw new Error("Payment does not match checkout");
      }
      const { user, clerkId, orderItems, shippingAddress, totalPrice } = checkout;
      await Order.create(
        [
          {
            checkoutId,
            user,
            clerkId,
            orderItems,
            shippingAddress,
            totalPrice,
            paymentResult: { id: intent.id, status: "succeeded" },
          },
        ],
        { session },
      );

      for (const { product, quantity } of orderItems) {
        const result = await Product.updateOne(
          { _id: product, stock: { $gte: quantity } },
          { $inc: { stock: -quantity } },
          { session },
        );
        if (result.modifiedCount !== 1) throw new Error("Paid order needs inventory review");
      }
      if (checkoutId) await Checkout.deleteOne({ _id: checkoutId }, { session });
    });
  } catch (error) {
    // A concurrent delivery may have won the unique index race. Only acknowledge a committed order.
    if (error.code === 11000 && (await Order.exists(payment))) return;
    throw error;
  }
}

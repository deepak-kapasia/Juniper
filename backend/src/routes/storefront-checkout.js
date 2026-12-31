import express from "express";
import mongoose from "mongoose";
import Stripe from "stripe";
import { StorefrontCart } from "./storefront-cart.js";

const orderSchema = new mongoose.Schema(
  {
    owner: { type: String, required: true },
    revision: { type: Number, required: true },
    items: [
      {
        _id: false,
        product: mongoose.Schema.Types.ObjectId,
        name: String,
        quantity: Number,
        cents: Number,
      },
    ],
    amount: { type: Number, required: true },
    paymentId: { type: String, unique: true, sparse: true },
    paidAt: Date,
  },
  { timestamps: true },
);
orderSchema.index({ owner: 1, revision: 1 }, { unique: true });
orderSchema.index({ owner: 1, paidAt: -1 });
export const StorefrontOrder = mongoose.model("StorefrontOrder", orderSchema);

export function testPayments(env) {
  const key = env.STRIPE_SECRET_KEY;
  if (!key && !env.STRIPE_WEBHOOK_SECRET) return null;
  if (
    !/^(sk|rk|rkcs)_test_[A-Za-z0-9]+$/.test(key) ||
    !env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")
  ) {
    console.warn("Test checkout disabled. Check the sandbox key and webhook.");
    return null;
  }
  return {
    stripe: new Stripe(key, { timeout: 12000, maxNetworkRetries: 1 }),
    secret: env.STRIPE_WEBHOOK_SECRET,
  };
}

function receipt(order) {
  const { _id, amount, paidAt, items } = order;
  return { id: String(_id), amount, paidAt, items };
}

async function snapshot(owner, revision) {
  const cart = await StorefrontCart.findOne({ owner, revision }).populate("items.product").lean();
  if (!cart?.items.length) return null;
  const items = [];
  let amount = 0;
  for (const { product, quantity } of cart.items) {
    if (!product || product.stock < quantity || !Number.isSafeInteger(quantity) || quantity < 1)
      return null;
    const cents = Math.round(product.price * 100);
    amount += cents * quantity;
    items.push({ product: product._id, name: product.name, quantity, cents });
  }
  if (!Number.isSafeInteger(amount) || amount < 50 || amount > 99999999) return null;
  const filter = { owner, revision };
  try {
    return await StorefrontOrder.findOneAndUpdate(
      filter,
      {
        $setOnInsert: { owner, revision, items, amount },
      },
      { upsert: true, new: true, timestamps: false },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    return StorefrontOrder.findOne(filter);
  }
}

// The webhook, checkout request and receipt check can arrive in any order.
// A later cart edit must survive payment for an earlier revision.
async function settle(intent) {
  if (
    intent.livemode !== false ||
    intent.status !== "succeeded" ||
    intent.currency !== "usd" ||
    !intent.id?.startsWith("pi_")
  ) {
    throw new Error("Unexpected test payment");
  }
  return mongoose.connection.transaction(async (session) => {
    const order = await StorefrontOrder.findOne({ paymentId: intent.id }).session(session);
    if (
      !order ||
      order.id !== intent.metadata?.juniperOrder ||
      order.amount !== intent.amount ||
      order.amount !== intent.amount_received
    )
      throw new Error("Payment mismatch");
    if (order.paidAt) return order;
    order.paidAt = new Date();
    await order.save({ session });
    await StorefrontCart.updateOne(
      { owner: order.owner, revision: order.revision },
      { $set: { items: [] }, $inc: { revision: 1 } },
      { session },
    );
    return order;
  });
}

export function checkoutWebhook({ stripe, secret }) {
  return async (req, res) => {
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, req.get("stripe-signature"), secret);
    } catch {
      return res.status(400).json({ error: "Invalid webhook signature" });
    }
    if (event.type === "payment_intent.succeeded" && event.data.object.metadata?.juniperOrder) {
      if (event.livemode !== false) return res.sendStatus(400);
      await settle(event.data.object);
    }
    res.json({ received: true });
  };
}

// Never accept a real card number, customer or arbitrary payment method from the browser.
const testCards = new Map([
  ["visa", "pm_card_visa"],
  ["decline", "pm_card_chargeDeclined"],
]);

async function pay(order, stripe, card) {
  const intents = stripe.paymentIntents;
  const intent = order.paymentId
    ? await intents.retrieve(order.paymentId)
    : await intents.create(
        {
          amount: order.amount,
          currency: "usd",
          payment_method_types: ["card"],
          metadata: { juniperOrder: order.id },
          description: "Juniper test order " + order.id.slice(-8),
        },
        { idempotencyKey: "juniper-create-" + order.id },
      );
  if (
    intent.livemode !== false ||
    intent.metadata?.juniperOrder !== order.id ||
    intent.amount !== order.amount ||
    intent.currency !== "usd" ||
    !intent.id?.startsWith("pi_")
  )
    throw new Error("Unexpected payment intent");

  // Link the intent before confirming so even an immediate webhook can find it.
  if (!order.paymentId) {
    const linked = await StorefrontOrder.updateOne(
      { _id: order._id, $or: [{ paymentId: null }, { paymentId: intent.id }] },
      { $set: { paymentId: intent.id } },
    );
    if (!linked.matchedCount) throw new Error("Conflicting payment intent");
  }
  if (intent.status === "succeeded") return settle(intent);
  if (intent.status !== "requires_payment_method") return null;
  const result = await intents.confirm(
    intent.id,
    { payment_method: testCards.get(card) },
    { idempotencyKey: "juniper-confirm-" + order.id + "-" + card },
  );
  return result.status === "succeeded" ? settle(result) : null;
}

export function checkoutRoutes(payments) {
  const router = express.Router();
  router.get("/orders", async (_req, res) => {
    const orders = await StorefrontOrder.find({ owner: res.locals.owner, paidAt: { $ne: null } })
      .sort({ paidAt: -1 })
      .limit(20)
      .lean();
    res.json({ orders: orders.map(receipt) });
  });
  router.use((_req, res, next) => {
    if (!payments) return res.status(503).json({ error: "Stripe test checkout is unavailable." });
    next();
  });
  router.post("/", express.json({ limit: "1kb" }), async (req, res) => {
    const { revision, card } = req.body ?? {};
    if (!Number.isSafeInteger(revision) || revision < 1 || !testCards.has(card))
      return res.status(400).json({ error: "Select a supported test card." });
    const owner = res.locals.owner;
    const previous = await StorefrontOrder.findOne({ owner, revision, paidAt: { $ne: null } });
    if (previous) return res.json({ order: receipt(previous) });
    const order = await snapshot(owner, revision);
    if (!order) return res.status(409).json({ error: "Bag changed or product unavailable." });
    const paid = await pay(order, payments.stripe, card);
    if (!paid) return res.status(202).json({ pending: true, id: order.id });
    res.json({ order: receipt(paid) });
  });
  router.get("/:id", async (req, res) => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.sendStatus(404);
    let order = await StorefrontOrder.findOne({ _id: req.params.id, owner: res.locals.owner });
    if (!order?.paymentId) return res.sendStatus(404);
    if (!order.paidAt) {
      const intent = await payments.stripe.paymentIntents.retrieve(order.paymentId);
      if (intent.status !== "succeeded") return res.status(202).json({ pending: true });
      order = await settle(intent);
    }
    res.json({ order: receipt(order) });
  });
  router.use((error, _req, res, _next) => {
    if (error.type?.startsWith("entity.")) return res.sendStatus(400);
    if (error.type === "StripeCardError")
      return res.status(402).json({ error: "Test card declined. No payment was made." });
    console.error("Test checkout error", error.type || error.name, error.code);
    res.status(503).json({ error: "Stripe test checkout is unavailable. Try again later." });
  });
  return router;
}

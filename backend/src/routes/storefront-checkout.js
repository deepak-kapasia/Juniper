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
    attempt: { type: Number, default: 0 },
    sessionId: { type: String, unique: true, sparse: true },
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
    !env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
    !URL.canParse(env.STOREFRONT_URL) ||
    new URL(env.STOREFRONT_URL).origin !== env.CLIENT_URL
  ) {
    console.warn("Test checkout disabled. Check the sandbox key, webhook and storefront URL.");
    return null;
  }
  return {
    stripe: new Stripe(key, { timeout: 12000, maxNetworkRetries: 1 }),
    secret: env.STRIPE_WEBHOOK_SECRET,
    home: env.STOREFRONT_URL,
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

// A signed webhook and a shopper returning from Stripe can arrive in either order.
// Keep the shared demo inventory reusable. Clear only the exact bag revision purchased.
async function settle(checkout) {
  if (
    checkout.livemode !== false ||
    checkout.mode !== "payment" ||
    checkout.status !== "complete" ||
    checkout.payment_status !== "paid" ||
    checkout.currency !== "usd" ||
    typeof checkout.payment_intent !== "string" ||
    !checkout.payment_intent.startsWith("pi_")
  )
    throw new Error("Unexpected payment");
  return mongoose.connection.transaction(async (session) => {
    const order = await StorefrontOrder.findOne({ sessionId: checkout.id }).session(session);
    if (
      !order ||
      String(order._id) !== checkout.metadata?.juniperOrder ||
      order.amount !== checkout.amount_total ||
      (order.paymentId && order.paymentId !== checkout.payment_intent)
    )
      throw new Error("Payment mismatch");
    if (order.paidAt) return order;
    order.paidAt = new Date();
    order.paymentId = checkout.payment_intent;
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
    if (event.type === "checkout.session.completed" && event.data.object.metadata?.juniperOrder) {
      if (event.livemode !== false) return res.sendStatus(400);
      await settle(event.data.object);
    }
    res.json({ received: true });
  };
}

async function openSession(order, payments) {
  const { stripe, home } = payments;
  if (order.sessionId) {
    const current = await stripe.checkout.sessions.retrieve(order.sessionId);
    if (current.status !== "expired") return current;
    // Rotate only after Stripe reports expiry. A canceled redirect can safely resume.
    order = await StorefrontOrder.findOneAndUpdate(
      { _id: order._id, sessionId: current.id, paidAt: null },
      { $unset: { sessionId: 1 }, $inc: { attempt: 1 } },
      { new: true },
    );
    if (!order) return null;
  }
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: "juniper-test@example.com",
      metadata: { juniperOrder: order.id },
      line_items: order.items.map((line) => ({
        price_data: { currency: "usd", unit_amount: line.cents, product_data: { name: line.name } },
        quantity: line.quantity,
      })),
      success_url: home + "?order=" + order.id,
      cancel_url: home + "?checkout=cancelled",
      custom_text: {
        submit: {
          message: "Juniper test order. Use a Stripe test card only. No delivery or real charge.",
        },
      },
    },
    { idempotencyKey: "juniper-" + order.id + "-" + order.attempt },
  );
  if (
    session.livemode !== false ||
    !session.id?.startsWith("cs_test_") ||
    session.amount_total !== order.amount ||
    session.currency !== "usd"
  )
    throw new Error("Unexpected checkout session");
  const updated = await StorefrontOrder.updateOne(
    {
      _id: order._id,
      attempt: order.attempt,
      paidAt: null,
      $or: [{ sessionId: null }, { sessionId: session.id }],
    },
    { $set: { sessionId: session.id } },
  );
  return updated.matchedCount ? session : null;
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
    const revision = req.body?.revision;
    if (!Number.isSafeInteger(revision) || revision < 1) return res.sendStatus(400);
    const order = await snapshot(res.locals.owner, revision);
    if (!order || order.paidAt)
      return res
        .status(409)
        .json({ error: "Bag changed or product unavailable. Reload your bag." });
    const session = await openSession(order, payments);
    if (session?.payment_status === "paid") {
      const paid = await settle(session);
      return res.json({ order: receipt(paid) });
    }
    if (
      session?.livemode !== false ||
      session.status !== "open" ||
      !session.url ||
      new URL(session.url).origin !== "https://checkout.stripe.com"
    ) {
      return res.status(409).json({ error: "Checkout is no longer open. Check your orders." });
    }
    res.json({ url: session.url });
  });
  router.get("/:id", async (req, res) => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.sendStatus(404);
    let order = await StorefrontOrder.findOne({ _id: req.params.id, owner: res.locals.owner });
    if (!order?.sessionId) return res.sendStatus(404);
    if (!order.paidAt) {
      const session = await payments.stripe.checkout.sessions.retrieve(order.sessionId);
      if (session.payment_status !== "paid") return res.status(202).json({ pending: true });
      order = await settle(session);
    }
    res.json({ order: receipt(order) });
  });
  router.use((error, _req, res, _next) => {
    if (error.type?.startsWith("entity.")) return res.sendStatus(400);
    console.error("Test checkout error", error.type || error.name, error.code);
    res.status(503).json({ error: "Stripe test checkout is unavailable. Try again later." });
  });
  return router;
}

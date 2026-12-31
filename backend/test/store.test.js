import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import Stripe from "stripe";
import { startSandbox } from "../scripts/mongo.js";
import { Product } from "../src/models/product.model.js";
import { Order, Checkout } from "../src/models/order.model.js";
import { Cart } from "../src/models/cart.model.js";
import { User } from "../src/models/user.model.js";
import { startCheckout, fulfillPayment } from "../src/services/checkout.js";
import { getCatalog } from "../src/controllers/catalog.controller.js";
import { addToCart } from "../src/controllers/cart.controller.js";

// The Stripe SDK is used only to sign and verify local fixtures. No requests leave this process.
const secret = "whsec_local_fixture";
const stripe = new Stripe("sk_test_local_fixture");
let dbStop, server, base, user, products;

before(async () => {
  dbStop = await startSandbox();
  await Promise.all([Product, Order, Checkout, User, Cart].map((model) => model.init()));
  user = await User.create({
    name: "Test",
    email: "test@example.com",
    clerkId: "local",
    stripeCustomerId: "cus_local",
  });
  const { ENV } = await import("../src/config/env.js");
  ENV.STRIPE_SECRET_KEY = "sk_test_local_fixture";
  ENV.STRIPE_WEBHOOK_SECRET = secret;
  const { handleWebhook } = await import("../src/controllers/payment.controller.js");
  const app = express();
  app.get("/catalog", getCatalog);
  app.post("/webhook", express.raw({ type: "application/json" }), handleWebhook);
  app.post("/cart", express.json(), (req, res) => {
    req.user = user;
    return addToCart(req, res);
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  await Promise.all([Product, Order, Checkout, Cart].map((m) => m.deleteMany({})));
  products = await Product.insertMany(
    [
      { name: "Travel Bag", category: "Fashion", price: 14.5, stock: 5, averageRating: 4.1 },
      { name: "Gym Bag", category: "Sports", price: 12, stock: 4, averageRating: 4.7 },
      { name: "Book (A+)", category: "Books", price: 12, stock: 0, averageRating: 4.9 },
      { name: "Mini Bag", category: "Fashion", price: 10, stock: 3, averageRating: 3.2 },
    ].map((p) => ({ ...p, images: ["test.jpg"], description: "Sample", createdAt: new Date(0) })),
  );
});

after(async () => {
  server?.close();
  await dbStop?.();
});

const catalog = async (params) => (await fetch(`${base}/catalog?${params}`)).json();

test("combines trimmed literal search, category, inclusive prices and stock", async () => {
  const page = await catalog("q=%20bAG%20&category=Fashion&minPrice=11&maxPrice=14.50&inStock=true");
  assert.deepEqual(
    page.items.map((p) => p.name),
    ["Travel Bag"],
  );
  assert.deepEqual(page.categories, ["Books", "Fashion", "Sports"]);
  assert.equal((await catalog("q=%28A%2B")).total, 1);
  assert.equal((await catalog("q=.*")).total, 0);
  assert.equal((await catalog("inStock=true")).total, 3);
  assert.equal((await catalog("minPrice=0&maxPrice=0")).total, 0);
});

test("pages through tied prices without skipping or repeating rows", async () => {
  const a = await catalog("sort=price-asc&limit=2");
  const b = await catalog(`sort=price-asc&limit=2&page=${a.nextPage}`);
  assert.equal(a.total, 4);
  assert.equal(b.nextPage, null);
  const all = [...a.items, ...b.items];
  assert.equal(new Set(all.map((p) => p._id)).size, 4);
  assert.deepEqual(
    all.map((p) => p.price),
    [10, 12, 12, 14.5],
  );
  assert.equal((await catalog("sort=rating")).items[0].name, "Book (A+)");
  assert.equal((await catalog("sort=price-desc")).items[0].name, "Travel Bag");
});

test("rejects malformed filters, duplicate parameters and excessive page sizes", async () => {
  for (const invalid of [
    "page=0",
    "page=1.2",
    "limit=51",
    "minPrice=-1",
    "maxPrice=4.333",
    "maxPrice=0&minPrice=1",
    "q=one&q=two",
    "sort=unknown",
    "inStock=yes",
    "q=" + "a".repeat(81),
  ]) {
    assert.equal((await fetch(`${base}/catalog?${invalid}`)).status, 400, invalid);
  }
});

test("adding several units to an existing cart line respects quantity and available stock", async () => {
  const post = (quantity) =>
    fetch(`${base}/cart`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: products[0].id, quantity }),
    });
  assert.equal((await post(1)).status, 200);
  assert.equal((await (await post(3)).json()).cart.items[0].quantity, 4);
  for (const qty of [2, -1, 2.5, "2"]) assert.equal((await post(qty)).status, 400);
});

function request() {
  return {
    cartItems: products
      .slice(0, 2)
      .map((product) => ({ product: { _id: product.id, price: 0.01 }, quantity: 2 })),
    shippingAddress: {
      fullName: "Test",
      streetAddress: "Unit 1",
      city: "Test",
      state: "CA",
      zipCode: "12345",
      phoneNumber: "123",
    },
  };
}

function fakeStripe() {
  const calls = new Map();
  return {
    calls,
    paymentIntents: {
      async create(params, options) {
        const key = options.idempotencyKey;
        assert.ok(key.startsWith("checkout:"));
        if (!calls.has(key))
          calls.set(key, {
            ...params,
            id: "pi_" + randomUUID(),
            status: "succeeded",
            amount_received: params.amount,
          });
        return calls.get(key);
      },
      async retrieve(id) {
        return [...calls.values()].find((intent) => intent.id === id);
      },
    },
  };
}

function webhook(intent, signed = true) {
  const payload = JSON.stringify({
    id: "evt_" + randomUUID(),
    type: "payment_intent.succeeded",
    data: { object: intent },
  });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return fetch(`${base}/webhook`, {
    method: "POST",
    body: payload,
    headers: { "Content-Type": "application/json", "stripe-signature": signed ? signature : "bad" },
  });
}

test("client prices are ignored and retries reuse one immutable payment attempt", async () => {
  const key = randomUUID();
  const gateway = fakeStripe();
  const payment = await startCheckout(gateway, user, request(), key);
  assert.equal(payment.amount, 6724);
  assert.deepEqual(Object.keys(payment.metadata), ["checkoutId"]);
  await Product.updateMany({}, { price: 50 });
  const retry = await startCheckout(gateway, user, request(), key);
  assert.equal(retry.id, payment.id);
  assert.equal(gateway.calls.size, 1);
  const changed = request();
  changed.shippingAddress.city = "Elsewhere";
  await assert.rejects(startCheckout(gateway, user, changed, key), { status: 409 });
});

test("invalid attempts never reach the payment gateway", async () => {
  const gateway = fakeStripe();
  const payload = request();
  await assert.rejects(startCheckout(gateway, user, payload, ""), { status: 400 });
  payload.cartItems.push(...payload.cartItems, ...payload.cartItems);
  await assert.rejects(startCheckout(gateway, user, payload, randomUUID()), { status: 409 });
  payload.cartItems[0].quantity = -3;
  await assert.rejects(startCheckout(gateway, user, payload, randomUUID()), { status: 400 });
  assert.equal(gateway.calls.size, 0);
});

test("rejects a forged signature or mismatched amount before writing an order", async () => {
  const intent = await startCheckout(fakeStripe(), user, request(), randomUUID());
  assert.equal((await webhook(intent, false)).status, 400);
  await assert.rejects(fulfillPayment({ ...intent, amount_received: 1 }), /does not match/);
  assert.equal(await Order.countDocuments(), 0);
});

test("concurrent signed retries create one order and deduct inventory once", async () => {
  const key = randomUUID();
  const gateway = fakeStripe();
  const intent = await startCheckout(gateway, user, request(), key);
  const responses = await Promise.all(Array.from({ length: 6 }, () => webhook(intent)));
  assert.deepEqual(
    responses.map((r) => r.status),
    Array(6).fill(200),
  );
  assert.equal((await webhook(intent)).status, 200);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await Order.findOne()).totalPrice, 67.24);
  assert.equal((await Product.findById(products[0].id)).stock, 3);
  assert.equal((await Product.findById(products[1].id)).stock, 2);
  assert.equal(await Checkout.countDocuments(), 0);
  await assert.rejects(startCheckout(gateway, user, request(), key), { status: 409 });
});

test("a later stock failure rolls back the entire order and permits a retry", async () => {
  const intent = await startCheckout(fakeStripe(), user, request(), randomUUID());
  await Product.updateOne({ _id: products[1]._id }, { stock: 1 });
  assert.equal((await webhook(intent)).status, 500);
  assert.equal(await Order.countDocuments(), 0);
  assert.equal((await Product.findById(products[0].id)).stock, 5);
  await Product.updateOne({ _id: products[1]._id }, { stock: 2 });
  assert.equal((await webhook(intent)).status, 200);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await Product.findById(products[1].id)).stock, 0);
});

test("already-issued intents using the original metadata can still settle once", async () => {
  const item = products[0];
  const intent = {
    id: "pi_legacy",
    status: "succeeded",
    amount_received: 2566,
    currency: "usd",
    metadata: {
      userId: user.id,
      clerkId: user.clerkId,
      totalPrice: "25.66",
      orderItems: JSON.stringify([
        { product: item.id, price: item.price, name: item.name, quantity: 1, image: item.images[0] },
      ]),
      shippingAddress: JSON.stringify(request().shippingAddress),
    },
  };
  assert.equal((await webhook(intent)).status, 200);
  assert.equal((await webhook(intent)).status, 200);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await Product.findById(item.id)).stock, 4);
});

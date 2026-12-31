import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import Stripe from "stripe";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from "jose";
import { startSandbox } from "../scripts/mongo.js";
import { catalogApp, prepareCatalog } from "../src/catalog-app.js";
import { StorefrontOrder, testPayments } from "../src/routes/storefront-checkout.js";
import { sampleProducts } from "../scripts/sample-products.js";

const origin = "https://shop.example";
const secret = "whsec_test_fixture";
const webhooks = new Stripe("sk_test_fixture").webhooks;
const intents = new Map();
const attempts = new Map();
const stripe = {
  webhooks,
  paymentIntents: {
    async list() {
      return { data: [...intents.values()].slice(0, 1) };
    },
    async create(params, options) {
      if (attempts.has(options.idempotencyKey)) return attempts.get(options.idempotencyKey);
      const id = "pi_" + intents.size;
      const result = { ...params, id, status: "requires_payment_method", livemode: false };
      attempts.set(options.idempotencyKey, result);
      intents.set(id, result);
      return result;
    },
    async retrieve(id) {
      return intents.get(id);
    },
    async confirm(id, params, options) {
      if (params.payment_method === "pm_card_chargeDeclined")
        throw Object.assign(new Error("Declined"), { type: "StripeCardError" });
      assert.equal(params.payment_method, "pm_card_visa");
      assert.ok(options.idempotencyKey);
      const result = paid(intents.get(id));
      intents.set(id, result);
      return result;
    },
  },
};
let stop, server, api, alice, bob, token, auth;
before(async () => {
  stop = await startSandbox("juniper_demo");
  await prepareCatalog();
  const issuer = "https://clerk.example";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  token = (sub) =>
    new SignJWT({ sub, iss: issuer, azp: origin, sid: "sess_demo" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("5m")
      .sign(privateKey);
  alice = await token("alice");
  bob = await token("bob");
  auth = { issuer, keys };
  server = catalogApp(origin, auth, { stripe, secret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  api = "http://127.0.0.1:" + server.address().port + "/api";
});
after(async () => {
  server?.close();
  await stop?.();
});
function call(token, path, body, base = api) {
  return fetch(base + path, {
    headers: {
      Origin: origin,
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    method: body ? (path === "/cart" ? "PUT" : "POST") : "GET",
    body: JSON.stringify(body),
  });
}
const cart = async (token) => (await call(token, "/cart")).json();
const orders = async (token) => (await (await call(token, "/checkout/orders")).json()).orders;
const save = (token, revision, quantity) =>
  call(token, "/cart", { revision, items: [{ productId: sampleProducts[0]._id, quantity }] });
const paid = (intent) => ({ ...intent, status: "succeeded", amount_received: intent.amount });
const notify = (object, signingSecret = secret) => {
  const payload = JSON.stringify({
    type: "payment_intent.succeeded",
    livemode: false,
    data: { object },
  });
  return fetch(api + "/checkout/webhook", {
    method: "POST",
    body: payload,
    headers: {
      "Content-Type": "application/json",
      "stripe-signature": webhooks.generateTestHeaderString({ payload, secret: signingSecret }),
    },
  });
};

test("rejects live credentials, missing auth and stale carts", async () => {
  assert.equal(
    testPayments({
      STRIPE_SECRET_KEY: "sk_live_disabled",
      STRIPE_WEBHOOK_SECRET: secret,
      CLIENT_URL: origin,
    }),
    null,
  );
  assert.equal((await fetch(api + "/checkout", { method: "POST" })).status, 401);
  assert.equal((await fetch(api + "/checkout/simulate", { method: "POST" })).status, 401);
  assert.equal((await call(alice, "/checkout/simulate", { revision: -1 })).status, 400);
  assert.equal((await call(alice, "/checkout/simulate", { revision: 1 })).status, 409);
  assert.equal((await (await call(alice, "/checkout/options")).json()).stripe, true);
  assert.equal((await call(alice, "/checkout", { revision: 1, card: "visa" })).status, 409);
  assert.equal((await call(alice, "/checkout", { revision: 1, card: "anything" })).status, 400);
  assert.equal(intents.size, 0);
});

test("a decline preserves the bag and a successful retry charges the server total once", async () => {
  assert.equal((await save(alice, 0, 2)).status, 200);
  const body = { revision: 1, amount: 1, owner: "bob", card: "decline" };
  assert.equal((await call(alice, "/checkout", body)).status, 402);
  const conflict = await call(alice, "/checkout/simulate", { revision: 1 });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "stripe_attempt");
  const intent = intents.get("pi_0");
  assert.equal(intent.amount, 29998);
  const path = "/checkout/" + intent.metadata.juniperOrder;
  assert.equal((await call(bob, path)).status, 404);
  assert.equal((await call(alice, path)).status, 202);
  assert.equal((await notify(paid(intent), "wrong")).status, 400);
  assert.equal((await notify({ ...paid(intent), amount_received: 1 })).status, 503);
  assert.equal((await orders(alice)).length, 0);
  assert.equal((await cart(alice)).items[0].quantity, 2);
  const success = { ...body, card: "visa" };
  const receipt = await (await call(alice, "/checkout", success)).json();
  assert.equal(receipt.order.amount, 29998);
  assert.deepEqual(await (await call(alice, "/checkout", success)).json(), receipt);
  assert.equal(intents.size, 1);
  assert.equal((await orders(alice)).length, 1);
  assert.equal((await orders(bob)).length, 0);
  assert.deepEqual(await cart(alice), { revision: 2, items: [] });
});

test("concurrent webhooks and confirmation preserve edits made during checkout", async () => {
  await save(bob, 0, 1);
  await call(bob, "/checkout", { revision: 1, card: "decline" });
  const complete = paid(intents.get("pi_1"));
  intents.set(complete.id, complete);
  await save(bob, 1, 3);
  const results = await Promise.all([
    notify(complete),
    notify(complete),
    call(bob, "/checkout/" + complete.metadata.juniperOrder),
  ]);
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200, 200],
  );
  assert.equal((await cart(bob)).items[0].quantity, 3);
  assert.equal((await orders(bob)).length, 1);
  assert.equal(await StorefrontOrder.countDocuments({ paymentId: complete.id }), 1);
});

async function alternateApi(t, payments) {
  const instance = catalogApp(origin, auth, payments).listen(0, "127.0.0.1");
  t.after(() => instance.close());
  await once(instance, "listening");
  return "http://127.0.0.1:" + instance.address().port + "/api";
}

test("no Stripe configuration still supports private, idempotent demo orders and old receipts", async (t) => {
  const base = await alternateApi(t, null);
  const user = await token("demo");
  const request = (path, body) => call(user, "/checkout" + path, body, base);
  const pastUser = await token("past");
  await save(pastUser, 0, 1);
  const pastPayment = await call(pastUser, "/checkout", { revision: 1, card: "visa" });
  const { order: old } = await pastPayment.json();
  const before = intents.size;
  assert.deepEqual(await (await request("/options")).json(), { stripe: false, simulation: true });
  const prior = await call(pastUser, "/checkout/" + old.id, undefined, base);
  assert.deepEqual((await prior.json()).order, old);
  await save(user, 0, 2);
  assert.equal((await request("", { revision: 1, card: "visa" })).status, 503);
  const simulate = () =>
    request("/simulate", { revision: 1, amount: 1, owner: "bob", paidAt: new Date() });
  const results = await Promise.all([simulate(), simulate()]);
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  );
  const { order } = await results[0].json();
  assert.deepEqual((await results[1].json()).order, order);
  assert.ok(order.simulatedAt);
  assert.equal(order.paidAt, undefined);
  assert.equal(order.amount, 29998);
  assert.equal((await StorefrontOrder.findById(order.id)).paymentId, undefined);
  assert.deepEqual((await (await request("/" + order.id)).json()).order, order);
  assert.equal((await call(bob, "/checkout/" + order.id)).status, 404);
  assert.deepEqual(await orders(user), [order]);
  assert.deepEqual(await cart(user), { revision: 2, items: [] });
  await save(user, 2, 1);
  assert.deepEqual((await (await simulate()).json()).order, order);
  assert.equal((await cart(user)).revision, 3);
  assert.equal((await call(user, "/checkout", { revision: 1, card: "visa" })).status, 409);
  assert.equal(intents.size, before);
});

test("expired sandbox leaves the bag intact until the shopper requests a simulation", async (t) => {
  const user = await token("expired");
  let reads = 0;
  const expired = async () => {
    throw Object.assign(new Error("Expired test sandbox"), { type: "StripeAuthenticationError" });
  };
  const base = await alternateApi(t, {
    stripe: {
      webhooks,
      paymentIntents: {
        list: () => {
          reads++;
          return expired();
        },
        create: expired,
      },
    },
    secret,
  });
  const request = (path, body) => call(user, "/checkout" + path, body, base);
  await save(user, 0, 1);
  for (const response of await Promise.all([request("/options"), request("/options")])) {
    assert.deepEqual(await response.json(), { stripe: false, simulation: true });
  }
  assert.equal(reads, 1);
  const failed = await request("", { revision: 1, card: "visa" });
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).code, "stripe_unavailable");
  assert.deepEqual(await orders(user), []);
  assert.equal((await cart(user)).items.length, 1);
  const demo = await request("/simulate", { revision: 1 });
  assert.equal(demo.status, 200);
  assert.ok((await demo.json()).order.simulatedAt);
  assert.deepEqual(await cart(user), { revision: 2, items: [] });
  assert.equal(await StorefrontOrder.countDocuments({ owner: "expired" }), 1);
});

test("a slow Stripe request cannot confirm an order already completed by simulation", async (t) => {
  const user = await token("two-tabs");
  const flow = new EventEmitter();
  const creating = once(flow, "creating", { signal: AbortSignal.timeout(5000) });
  let confirmed = false;
  const base = await alternateApi(t, {
    secret,
    stripe: {
      webhooks,
      paymentIntents: {
        async create(...args) {
          flow.emit("creating");
          await once(flow, "resume");
          return stripe.paymentIntents.create(...args);
        },
        async confirm() {
          confirmed = true;
        },
      },
    },
  });
  await save(user, 0, 1);
  const stripeRequest = call(user, "/checkout", { revision: 1, card: "visa" }, base);
  await creating;
  const demo = await call(user, "/checkout/simulate", { revision: 1 });
  flow.emit("resume");
  assert.equal(demo.status, 200);
  assert.equal((await stripeRequest).status, 409);
  assert.equal(confirmed, false);
  assert.deepEqual(await orders(user), [(await demo.json()).order]);
  assert.deepEqual(await cart(user), { revision: 2, items: [] });
});

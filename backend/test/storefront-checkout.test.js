import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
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
let stop, server, api, alice, bob;
before(async () => {
  stop = await startSandbox("juniper_demo");
  await prepareCatalog();
  const issuer = "https://clerk.example";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const token = (sub) =>
    new SignJWT({ sub, iss: issuer, azp: origin, sid: "sess_demo" })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("5m")
      .sign(privateKey);
  alice = await token("alice");
  bob = await token("bob");
  server = catalogApp(origin, { issuer, keys }, { stripe, secret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  api = "http://127.0.0.1:" + server.address().port + "/api";
});
after(async () => {
  server?.close();
  await stop?.();
});
function call(token, path, body) {
  return fetch(api + path, {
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
  assert.equal((await call(alice, "/checkout", { revision: 1, card: "visa" })).status, 409);
  assert.equal((await call(alice, "/checkout", { revision: 1, card: "anything" })).status, 400);
  assert.equal(intents.size, 0);
});

test("a decline preserves the bag and a successful retry charges the server total once", async () => {
  assert.equal((await save(alice, 0, 2)).status, 200);
  const body = { revision: 1, amount: 1, owner: "bob", card: "decline" };
  assert.equal((await call(alice, "/checkout", body)).status, 402);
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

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
const home = origin + "/demo/";
const secret = "whsec_test_fixture";
const webhooks = new Stripe("sk_test_fixture").webhooks;
const sessions = new Map();
const attempts = new Map();
const stripe = {
  webhooks,
  checkout: {
    sessions: {
      async create(params, options) {
        if (attempts.has(options.idempotencyKey)) return attempts.get(options.idempotencyKey);
        const id = "cs_test_" + sessions.size;
        const result = {
          id,
          mode: "payment",
          status: "open",
          payment_status: "unpaid",
          livemode: false,
          currency: "usd",
          amount_total: params.line_items.reduce(
            (a, l) => a + l.price_data.unit_amount * l.quantity,
            0,
          ),
          metadata: params.metadata,
          url: "https://checkout.stripe.com/c/pay/" + id,
          success: params.success_url,
          cancel: params.cancel_url,
        };
        attempts.set(options.idempotencyKey, result);
        sessions.set(id, result);
        return result;
      },
      async retrieve(id) {
        return sessions.get(id);
      },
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
  server = catalogApp(origin, { issuer, keys }, { stripe, secret, home }).listen(0, "127.0.0.1");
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
const paid = (session) => ({
  ...session,
  status: "complete",
  payment_status: "paid",
  payment_intent: "pi_" + session.id,
});
const notify = (object, signingSecret = secret) => {
  const payload = JSON.stringify({
    type: "checkout.session.completed",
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
      STOREFRONT_URL: home,
    }),
    null,
  );
  assert.equal((await fetch(api + "/checkout", { method: "POST" })).status, 401);
  assert.equal((await call(alice, "/checkout", { revision: 1 })).status, 409);
  assert.equal(sessions.size, 0);
});

test("retries reuse the same server-priced session and only the owner can check payment", async () => {
  assert.equal((await save(alice, 0, 2)).status, 200);
  const body = { revision: 1, amount: 1, owner: "bob", success_url: "https://wrong.example" };
  const a = await (await call(alice, "/checkout", body)).json();
  assert.equal(a.url, "https://checkout.stripe.com/c/pay/cs_test_0");
  assert.deepEqual(await (await call(alice, "/checkout", body)).json(), a);
  const session = sessions.get("cs_test_0");
  assert.equal(session.amount_total, 29998);
  assert.equal(session.success, home + "?order=" + session.metadata.juniperOrder);
  assert.equal(session.cancel, home + "?checkout=cancelled");
  const path = "/checkout/" + session.metadata.juniperOrder;
  assert.equal((await call(bob, path)).status, 404);
  assert.equal((await call(alice, path)).status, 202);
  assert.equal((await notify(paid(session), "wrong")).status, 400);
  assert.equal((await notify({ ...paid(session), amount_total: 1 })).status, 503);
  assert.equal((await orders(alice)).length, 0);
  assert.equal((await cart(alice)).items[0].quantity, 2);
  const complete = paid(session);
  sessions.set(session.id, complete);
  const results = await Promise.all([notify(complete), notify(complete), call(alice, path)]);
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200, 200],
  );
  assert.equal((await orders(alice)).length, 1);
  assert.equal((await orders(bob)).length, 0);
  assert.deepEqual(await cart(alice), { revision: 2, items: [] });
  assert.equal(await StorefrontOrder.countDocuments({ paymentId: complete.payment_intent }), 1);
});

test("expired sessions can be replaced and a paid return preserves a newer bag", async () => {
  assert.equal((await save(bob, 0, 1)).status, 200);
  await call(bob, "/checkout", { revision: 1 });
  const session = sessions.get("cs_test_1");
  session.status = "expired";
  const newCheckout = await (await call(bob, "/checkout", { revision: 1 })).json();
  assert.match(newCheckout.url, /cs_test_2$/);
  const complete = paid(sessions.get("cs_test_2"));
  sessions.set(complete.id, complete);
  await save(bob, 1, 3);
  assert.equal((await call(bob, "/checkout/" + complete.metadata.juniperOrder)).status, 200);
  assert.equal((await notify(complete)).status, 200);
  assert.equal((await cart(bob)).items[0].quantity, 3);
  assert.equal((await orders(bob)).length, 1);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from "jose";
import { startSandbox } from "../scripts/mongo.js";
import { catalogApp, prepareCatalog } from "../src/catalog-app.js";
import { sampleProducts } from "../scripts/sample-products.js";

test("Clerk sessions own independent persistent bags with stock and revision checks", async (t) => {
  const stop = await startSandbox("juniper_demo");
  t.after(stop);
  await prepareCatalog();
  const origin = "https://store.example";
  const issuer = "https://clerk.example";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const app = catalogApp(origin, { issuer, keys });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/api/cart";
  const sign = (sub, extra = {}) =>
    new SignJWT({ sub, iss: issuer, azp: origin, sid: "sess_example", ...extra })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("60s")
      .sign(privateKey);
  const alice = await sign("user_a");
  const bob = await sign("user_b");
  const request = (token, body) =>
    fetch(url, {
      method: body ? "PUT" : "GET",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const read = async (token) => (await request(token)).json();
  const line = { productId: sampleProducts[0]._id, quantity: 2 };
  const first = { revision: 0, items: [line] };
  assert.equal((await fetch(url)).status, 401);
  for (const token of [
    "invalid",
    await sign("user_a", { azp: "https://other.example" }),
    await sign("user_a", { sts: "pending" }),
    await sign("user_a", { iss: "https://other.example" }),
  ]) {
    assert.equal((await request(token, first)).status, 401);
  }
  const preflight = await fetch(url, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  assert.match(preflight.headers.get("access-control-allow-methods"), /PUT/);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/i);
  assert.equal((await request(alice, { ...first, owner: "user_b" })).status, 200);
  assert.equal((await request(alice, first)).status, 409);
  assert.deepEqual(await read(bob), { items: [], revision: 0 });
  assert.equal((await request(bob, first)).status, 200);
  const updated = { revision: 1, items: [{ ...line, quantity: 3 }] };
  const edits = await Promise.all([request(alice, updated), request(alice, updated)]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  await prepareCatalog();
  const cart = await read(await sign("user_a"));
  assert.equal(cart.items[0].product.name, sampleProducts[0].name);
  assert.equal(cart.items[0].quantity, 3);
  assert.equal(cart.revision, 2);
  assert.equal((await request(alice, { revision: 2, items: [line, line] })).status, 400);
  assert.equal(
    (await request(alice, { revision: 2, items: [{ ...line, quantity: 999 }] })).status,
    422,
  );
  assert.equal((await request(alice, { revision: 2, items: [] })).status, 200);
  assert.deepEqual((await read(alice)).items, []);
  assert.equal((await read(bob)).items[0].quantity, 2);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { startSandbox } from "../scripts/mongo.js";
import { Product } from "../src/models/product.model.js";
import { catalogApp, prepareCatalog } from "../src/catalog-app.js";
import { sampleProducts } from "../scripts/sample-products.js";

test("the public catalog is read-only and survives restarts without replacing inventory", async (t) => {
  const origin = "https://example.org";
  const server = catalogApp(origin).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const api = "http://127.0.0.1:" + server.address().port + "/api";
  const catalog = api + "/products/catalog";
  assert.equal((await fetch(api + "/health")).status, 503);
  assert.equal((await fetch(catalog)).status, 503);
  await assert.rejects(prepareCatalog(), /juniper_demo/);

  const stop = await startSandbox("juniper_demo");
  t.after(stop);
  await prepareCatalog();
  await Product.updateOne({ _id: sampleProducts[0]._id }, { $set: { stock: 7 } });
  await prepareCatalog();
  assert.equal((await (await fetch(api + "/health")).json()).database, "connected");
  const response = await fetch(catalog + "?limit=2", { headers: { Origin: origin } });
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  const page = await response.json();
  assert.equal(page.total, sampleProducts.length);
  assert.equal(page.items[0].stock, 7);
  assert.equal(page.items.length, 2);
  assert.equal(page.nextPage, 2);
  assert.equal((await fetch(catalog + "?limit=0")).status, 400);
  assert.equal((await fetch(catalog, { method: "POST" })).status, 404);
  for (const route of ["/admin", "/orders", "/cart", "/users", "/payment"]) {
    assert.equal((await fetch(api + route)).status, 404);
  }
});

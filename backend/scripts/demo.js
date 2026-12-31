import express from "express";
import { fileURLToPath } from "node:url";
import { getCatalog } from "../src/controllers/catalog.controller.js";
import { Product } from "../src/models/product.model.js";
import { products } from "../src/seeds/products.js";
import { startSandbox } from "./mongo.js";

const stop = await startSandbox();
const app = express();
const port = Number(process.env.DEMO_PORT || 4173);
try {
  await Product.insertMany(
    products.map((product, index) => ({
      ...product,
      createdAt: new Date(Date.UTC(2026, 0, products.length - index)),
      stock: index === 6 ? 0 : product.stock,
    })),
  );
  // Only sample inventory is reachable. No user, payment or admin routes are mounted.
  app.get("/api/products/catalog", getCatalog);
  app.use(express.static(fileURLToPath(new URL("../../mobile/dist/", import.meta.url))));
  const server = app.listen(port, "127.0.0.1", (error) => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
      void stop();
      return;
    }
    console.log(`Juniper sample store at http://127.0.0.1:${port}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      server.close();
      void stop();
    });
  }
} catch (error) {
  await stop();
  throw error;
}

import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import { sampleProducts } from "../scripts/sample-products.js";
import { Product } from "./models/product.model.js";
import { StorefrontCart, storefrontCart } from "./routes/storefront-cart.js";
import { getCatalog } from "./controllers/catalog.controller.js";

// Only this dedicated database may be used by the public storefront.
export async function prepareCatalog() {
  if (mongoose.connection.name !== "juniper_demo") {
    throw new Error("The public catalog requires its own juniper_demo database");
  }
  await Promise.all([Product.init(), StorefrontCart.init()]);
  await Product.bulkWrite(
    sampleProducts.map(({ _id, ...product }) => ({
      updateOne: {
        filter: { _id },
        update: { $setOnInsert: product },
        upsert: true,
        timestamps: false,
      },
    })),
  );
}

export function catalogApp(origin, clerk) {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    cors({
      origin,
      methods: ["GET", "HEAD", "PUT"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  app.get("/", (_req, res) => {
    res.json({
      service: "Juniper catalog",
      health: "/api/health",
      catalog: "/api/products/catalog",
    });
  });

  // Render assigns outbound addresses before Atlas is configured. Fail closed until ready.
  app.use("/api", (_req, res, next) => {
    if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== "juniper_demo") {
      return res.status(503).json({ error: "Catalog unavailable" });
    }
    next();
  });
  app.get("/api/health", async (_req, res) => {
    await mongoose.connection.db.command({ ping: 1 });
    res.json({ status: "ok", database: "connected" });
  });
  app.get("/api/products/catalog", getCatalog);
  if (clerk?.issuer && origin) {
    app.use("/api/cart", storefrontCart({ ...clerk, origin }));
  }
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((_error, _req, res, _next) => {
    console.error("Catalog request failed");
    res.status(503).json({ error: "Catalog unavailable" });
  });
  return app;
}

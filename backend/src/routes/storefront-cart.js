import express from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import mongoose from "mongoose";
import { Product } from "../models/product.model.js";

// The Pages storefront needs only a Clerk subject. It never creates Stripe customers
// or stores email addresses, profile data or credentials in the demo database.
export const StorefrontCart = mongoose.model(
  "StorefrontCart",
  new mongoose.Schema({
    owner: { type: String, required: true, unique: true },
    revision: { type: Number, required: true },
    items: [
      {
        _id: false,
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
        quantity: { type: Number, min: 1, required: true },
      },
    ],
  }),
);

function validItems(items) {
  return (
    Array.isArray(items) &&
    items.length <= 50 &&
    items.every(
      (line) =>
        typeof line?.productId === "string" &&
        /^[0-9a-f]{24}$/.test(line.productId) &&
        Number.isSafeInteger(line.quantity) &&
        line.quantity > 0,
    ) &&
    new Set(items.map((line) => line.productId)).size === items.length
  );
}

export function storefrontAuth({ issuer, origin, keys }) {
  // The issuer is fixed by the service operator, never taken from the incoming JWT.
  const jwks = keys ?? createRemoteJWKSet(new URL("/.well-known/jwks.json", issuer));
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const bearer = req.get("authorization")?.match(/^Bearer (\S+)$/i);
    const denied = () => res.status(401).json({ error: "Sign in to access your bag" });
    if (!bearer) return denied();
    try {
      const { payload } = await jwtVerify(bearer[1], jwks, {
        issuer,
        algorithms: ["RS256"],
        requiredClaims: ["sub", "sid", "azp", "exp", "iat", "nbf"],
        clockTolerance: 5,
      });
      if (
        !origin ||
        payload.azp !== origin ||
        payload.sts === "pending" ||
        typeof payload.sid !== "string" ||
        !payload.sid ||
        typeof payload.sub !== "string" ||
        !payload.sub
      )
        return denied();
      res.locals.owner = payload.sub;
    } catch (error) {
      if (error.code === "ERR_JWKS_TIMEOUT" || error instanceof TypeError) {
        return res.status(503).json({ error: "Sign-in service unavailable" });
      }
      return denied();
    }
    next();
  };
}

export function storefrontCart() {
  const router = express.Router();
  router.get("/", async (_req, res) => {
    const cart = await StorefrontCart.findOne({ owner: res.locals.owner })
      .populate("items.product")
      .lean();
    res.json({
      revision: cart?.revision ?? 0,
      items: cart?.items.filter((row) => row.product) ?? [],
    });
  });

  // A revision check prevents an older tab from silently overwriting a newer bag.
  router.put("/", express.json({ limit: "8kb" }), async (req, res) => {
    const { revision, items } = req.body ?? {};
    if (!Number.isSafeInteger(revision) || revision < 0 || !validItems(items)) {
      return res.status(400).json({ error: "Invalid bag" });
    }
    const inventory = await Product.find({ _id: { $in: items.map((i) => i.productId) } }).lean();
    const products = new Map(inventory.map((p) => [String(p._id), p]));
    const rows = items.map(({ productId, quantity }) => ({
      product: products.get(productId),
      quantity,
    }));
    if (rows.some((row) => !row.product || row.product.stock < row.quantity)) {
      return res.status(422).json({ error: "Item unavailable or over stock limit" });
    }
    const conflict = () =>
      res.status(409).json({ error: "Your bag changed. Reload it and try again." });
    try {
      const saved = await StorefrontCart.updateOne(
        { owner: res.locals.owner, revision },
        {
          $set: {
            items: rows.map(({ product, quantity }) => ({ product: product._id, quantity })),
          },
          $inc: { revision: 1 },
        },
        { upsert: revision === 0 },
      );
      if (!saved.matchedCount && !saved.upsertedCount) return conflict();
    } catch (error) {
      if (error.code === 11000) return conflict();
      throw error;
    }
    res.json({ revision: revision + 1, items: rows });
  });
  router.use((error, _req, res, next) => {
    if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
      return res.status(400).json({ error: "Invalid bag" });
    }
    next(error);
  });
  return router;
}

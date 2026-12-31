import mongoose from "mongoose";
import { testPayments } from "./routes/storefront-checkout.js";
import { ENV } from "./config/env.js";
import { catalogApp, prepareCatalog } from "./catalog-app.js";

try {
  if (ENV.DB_URL) {
    await mongoose.connect(ENV.DB_URL, {
      dbName: "juniper_demo",
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
    });
    await prepareCatalog();
    console.log("Juniper catalog ready");
  } else {
    console.warn("DB_URL is missing. The catalog will return 503 until configured.");
  }
  catalogApp(ENV.CLIENT_URL || false, { issuer: ENV.CLERK_ISSUER }, testPayments(ENV)).listen(
    Number(ENV.PORT || 3000),
    "0.0.0.0",
  );
} catch (error) {
  // Connection errors can contain credentials.
  console.error("Catalog startup failed", error.name, error.code);
  await mongoose.disconnect();
  process.exitCode = 1;
}

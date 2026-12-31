import { products } from "../src/seeds/products.js";

// Keep the local database demo and the browser-only Pages build on the same fixture.
export const sampleProducts = products.map((product, index) => {
  const date = new Date(Date.UTC(2026, 0, products.length - index)).toISOString();
  return {
    ...product,
    _id: (index + 1).toString(16).padStart(24, "0"),
    createdAt: date,
    updatedAt: date,
    stock: index === 6 ? 0 : product.stock,
  };
});

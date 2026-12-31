import { Product } from "../models/product.model.js";

const sorts = new Map([
  ["newest", { createdAt: -1, _id: -1 }],
  ["price-asc", { price: 1, _id: 1 }],
  ["price-desc", { price: -1, _id: -1 }],
  ["rating", { averageRating: -1, _id: -1 }],
]);

function parseQuery(params) {
  const {
    q = "",
    category = "",
    sort = "newest",
    inStock = "false",
    minPrice,
    maxPrice,
    page = "1",
    limit = "16",
  } = params;
  const isPrice = (value) => value === undefined || /^\d{1,9}(\.\d{1,2})?$/.test(value);
  if (
    Object.values(params).some((v) => typeof v !== "string") ||
    q.length > 80 ||
    category.length > 60 ||
    !sorts.has(sort) ||
    !["true", "false"].includes(inStock) ||
    !isPrice(minPrice) ||
    !isPrice(maxPrice) ||
    Number(minPrice) > Number(maxPrice) ||
    !/^[1-9]\d{0,4}$/.test(page) ||
    !/^[1-9]\d?$/.test(limit) ||
    Number(limit) > 50
  )
    return null;

  const filter = {};
  // Treat punctuation like '+' and '(' as literal text.
  if (q.trim()) filter.name = { $regex: q.trim().replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"), $options: "i" };
  if (category) filter.category = category;
  if (inStock === "true") filter.stock = { $gt: 0 };
  if (minPrice !== undefined || maxPrice !== undefined) {
    filter.price = {};
    if (minPrice !== undefined) filter.price.$gte = Number(minPrice);
    if (maxPrice !== undefined) filter.price.$lte = Number(maxPrice);
  }
  return { filter, sort: sorts.get(sort), page: Number(page), limit: Number(limit) };
}

export async function getCatalog(req, res) {
  const query = parseQuery(req.query);
  if (!query) return res.status(400).json({ error: "Invalid catalog filters or page" });
  const { filter, sort, page, limit } = query;
  const offset = (page - 1) * limit;
  const [items, total, categories] = await Promise.all([
    Product.find(filter).sort(sort).skip(offset).limit(limit).lean(),
    Product.countDocuments(filter),
    // Always offer the full category list, including when a filter matches nothing.
    page === 1 ? Product.distinct("category") : undefined,
  ]);
  res.json({
    items,
    total,
    categories: categories?.sort(),
    nextPage: offset + items.length < total && items.length > 0 ? page + 1 : null,
  });
}

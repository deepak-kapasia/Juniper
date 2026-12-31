import type { Product } from "@/types";
import type { CatalogLoader } from "@/hooks/useProducts";

export function pagesCatalog(path: string, live?: CatalogLoader): CatalogLoader {
  let inventory: Promise<Product[]> | undefined;

  async function loadProducts(): Promise<Product[]> {
    const response = await fetch(path + "/catalog.json");
    if (!response.ok) throw new Error("Sample catalog unavailable");
    return response.json();
  }

  return async (params, signal) => {
    if (live) {
      try {
        const result = await live(params, signal);
        if (Array.isArray(result?.items)) return result;
      } catch (error) {
        // Cancel obsolete requests. A slow or unavailable server can use the bundled inventory.
        if (signal.aborted) throw error;
      }
    }

    const { q, category, minPrice, maxPrice, inStock, sort, page, limit } = params;
    // A canceled search must not cancel the file shared by subsequent searches.
    inventory ??= loadProducts().catch((error) => {
      inventory = undefined;
      throw error;
    });
    const products = await inventory;
    const term = q?.toLowerCase() ?? "";
    const results = products.filter(
      (item) =>
        item.name.toLowerCase().includes(term) &&
        (!category || item.category === category) &&
        (!minPrice || item.price >= Number(minPrice)) &&
        (!maxPrice || item.price <= Number(maxPrice)) &&
        (!inStock || item.stock > 0),
    );
    results.sort((a, b) => {
      if (sort === "price-asc") return a.price - b.price || a._id.localeCompare(b._id);
      if (sort === "price-desc") return b.price - a.price || b._id.localeCompare(a._id);
      if (sort === "rating") return b.averageRating - a.averageRating || b._id.localeCompare(a._id);
      return b.createdAt.localeCompare(a.createdAt) || b._id.localeCompare(a._id);
    });
    const start = (page - 1) * limit;
    return {
      items: results.slice(start, start + limit),
      total: results.length,
      categories:
        page === 1 ? Array.from(new Set(products.map((item) => item.category))).sort() : undefined,
      nextPage: start + limit < results.length ? page + 1 : null,
    };
  };
}

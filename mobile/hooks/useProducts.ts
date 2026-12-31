import type { Product } from "@/types";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";
import { useEffect, useState } from "react";

export const sortLabels = {
  newest: "Newest first",
  "price-asc": "Price, low to high",
  "price-desc": "Price, high to low",
  rating: "Highest rated",
};

export type Filters = {
  sort: keyof typeof sortLabels;
  minPrice: string;
  maxPrice: string;
  inStock: boolean;
};

export const defaults: Filters = { sort: "newest", minPrice: "", maxPrice: "", inStock: false };

type Page = {
  items: Product[];
  categories?: string[];
  total: number;
  nextPage: number | null;
};

type CatalogParams = Omit<Filters, "minPrice" | "maxPrice"> & {
  q?: string;
  category?: string;
  minPrice?: string;
  maxPrice?: string;
  page: number;
  limit: number;
};

export type CatalogLoader = (params: CatalogParams, signal: AbortSignal) => Promise<Page>;

export function apiCatalog(api: AxiosInstance): CatalogLoader {
  return async (params, signal) => {
    const response = await api.get<Page>("/products/catalog", { params, signal });
    return response.data;
  };
}

export default function useProducts(
  loadPage: CatalogLoader,
  search: string,
  category: string,
  filters: Filters,
) {
  const [q, setQuery] = useState("");
  const term = search.trim();
  useEffect(() => {
    if (!term) {
      setQuery("");
      return;
    }
    const timer = setTimeout(() => setQuery(term), 300);
    return () => clearTimeout(timer);
  }, [term]);

  const params = {
    q: q || undefined,
    category: category || undefined,
    sort: filters.sort,
    minPrice: filters.minPrice || undefined,
    maxPrice: filters.maxPrice || undefined,
    inStock: filters.inStock,
    limit: 8,
  };
  const query = useInfiniteQuery({
    queryKey: ["products", "catalog", params],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => loadPage({ ...params, page: pageParam }, signal),
    getNextPageParam: (last) => last.nextPage,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: 1,
  });

  return { query, debouncing: q !== term };
}

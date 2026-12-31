import type { Product } from "@/types";
import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";

export type Line = { product: Product; quantity: number };
type Cart = { revision: number; items: Line[] };
type Session = { getToken: () => Promise<string | null> };
const guestKey = "juniper.guest-bag.v1";
const api = axios.create({ baseURL: process.env.EXPO_PUBLIC_CATALOG_URL, timeout: 70000 });

function readGuest(): Line[] {
  try {
    const lines = JSON.parse(localStorage.getItem(guestKey) || "[]");
    if (!Array.isArray(lines) || lines.length > 50) return [];
    return lines.filter(
      ({ product: p, quantity }: Line) =>
        /^[0-9a-f]{24}$/.test(p._id) &&
        typeof p.name === "string" &&
        Number.isFinite(p.price) &&
        Number.isSafeInteger(p.stock) &&
        typeof p.images?.[0] === "string" &&
        p.images[0].startsWith("https://") &&
        Number.isSafeInteger(quantity) &&
        quantity > 0 &&
        quantity <= p.stock,
    );
  } catch {
    return [];
  }
}

function saveGuest(items: Line[]) {
  try {
    if (items.length) localStorage.setItem(guestKey, JSON.stringify(items));
    else localStorage.removeItem(guestKey);
    return true;
  } catch {
    return false;
  }
}

async function remoteCart(session: Session, signal: AbortSignal, cart?: Cart) {
  const token = await session.getToken();
  if (!token) throw new Error("Session expired");
  const { data } = await api.request<Cart>({
    url: "/cart",
    signal,
    headers: { Authorization: `Bearer ${token}` },
    method: cart ? "PUT" : "GET",
    data: cart && {
      revision: cart.revision,
      items: cart.items.map(({ product, quantity }) => ({ productId: product._id, quantity })),
    },
  });
  return data;
}

// Keeping the higher quantity makes importing the same guest bag twice harmless.
export function mergeGuest(saved: Line[], guest: Line[]) {
  const merged = new Map(saved.map((line) => [line.product._id, line]));
  for (const line of guest) {
    const current = merged.get(line.product._id);
    if (!current) merged.set(line.product._id, line);
    else
      merged.set(line.product._id, {
        product: current.product,
        quantity: Math.min(current.product.stock, Math.max(current.quantity, line.quantity)),
      });
  }
  return Array.from(merged.values());
}

// The parent keys the store by Clerk session so no account data survives a switch.
export function useStorefrontCart(session?: Session) {
  const [cart, setCart] = useState<Cart>(() => ({
    revision: 0,
    items: session ? [] : readGuest(),
  }));
  const [busy, setBusy] = useState(!!session);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const reload = useCallback(async () => {
    if (!session) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const { signal } = controller;
      let saved = await remoteCart(session, signal);
      const guest = readGuest();
      if (guest.length && !signal.aborted) {
        const items = mergeGuest(saved.items, guest);
        saved = await remoteCart(session, signal, { ...saved, items });
        if (!signal.aborted) saveGuest([]);
      }
      if (!signal.aborted) setCart(saved);
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t load your saved bag. Try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [session]);

  useEffect(() => {
    if (session) {
      void reload();
      return () => request.current?.abort();
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === guestKey) setCart({ revision: 0, items: readGuest() });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [session, reload]);

  async function change(product: Product, by: number) {
    if (busy || (session && error)) return;
    const line = cart.items.find((row) => row.product._id === product._id);
    const quantity = (line?.quantity ?? 0) + by;
    if (quantity < 0 || quantity > product.stock) return;
    const items = line
      ? cart.items
          .map((row) => (row === line ? { ...row, quantity } : row))
          .filter((r) => r.quantity)
      : [...cart.items, { product, quantity }];
    if (!session) {
      setCart({ ...cart, items });
      setError(saveGuest(items) ? "" : "Storage is unavailable. Your bag lasts until refresh.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const saved = await remoteCart(session, controller.signal, { ...cart, items });
      if (!controller.signal.aborted) setCart(saved);
    } catch (err) {
      setError(
        axios.isAxiosError(err) && err.response?.status === 409
          ? "Your bag changed on another device. Reload it to continue."
          : "Couldn’t confirm this change. Reload your bag to check.",
      );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return { cart: cart.items, change, reload, busy, error };
}

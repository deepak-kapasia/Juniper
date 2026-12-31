import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isAxiosError } from "axios";
import { type Session, storeRequest } from "@/lib/storeRequest";
import { colors, Sheet, ui } from "./ui";

type Order = {
  id: string;
  amount: number;
  paidAt: string;
  items: { product: string; name: string; cents: number; quantity: number }[];
};
const money = (cents: number) => "$" + (cents / 100).toFixed(2);

export function CheckoutButton({
  session,
  revision,
  disabled,
  reload,
}: {
  session: Session;
  revision: number;
  disabled: boolean;
  reload: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function start() {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const data = await storeRequest<{ url?: string; order?: Order }>(session, {
        method: "POST",
        url: "/checkout",
        data: { revision },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (data.order) {
        window.location.assign("?order=" + data.order.id);
        return;
      }
      if (!data.url || new URL(data.url).origin !== "https://checkout.stripe.com")
        throw new Error("Invalid checkout URL");
      window.location.assign(data.url);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (isAxiosError(cause) && cause.response?.status === 409) {
        setError("The bag changed. Check the updated items before trying again.");
        await reload();
      } else {
        setError("Couldn’t open Stripe test checkout. Your bag is saved. Try again later.");
      }
      request.current = null;
      setPending(false);
    }
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={{ backgroundColor: colors.well, borderRadius: 14, padding: 14, gap: 5 }}>
        <Text style={ui.accent}>Stripe test payment</Text>
        <Text style={ui.muted}>
          Use the test card below with any future expiry and any three-digit CVC. No real charge or
          delivery.
        </Text>
        <Text selectable style={[ui.label, { letterSpacing: 1.2 }]}>
          4242 4242 4242 4242
        </Text>
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={disabled || pending}
        style={[ui.button, (disabled || pending) && { opacity: 0.55 }]}
        onPress={start}
      >
        <Text style={ui.buttonText}>{pending ? "Opening Stripe…" : "Check out with Stripe"}</Text>
      </Pressable>
    </View>
  );
}

export function OrderSheet({
  session,
  orderId,
  close,
  reload,
}: {
  session: Session;
  orderId?: string;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const [orders, setOrders] = useState<Order[]>();
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      setMessage("");
      if (!orderId) {
        const data = await storeRequest<{ orders: Order[] }>(session, {
          url: "/checkout/orders",
          signal,
        });
        if (!signal.aborted) setOrders(data.orders);
        return;
      }
      // The return URL identifies an order. Only the API can confirm payment.
      const result = await storeRequest<{ order?: Order; pending?: boolean }>(session, {
        url: "/checkout/" + orderId,
        signal,
      });
      if (signal.aborted) return;
      if (!result.order?.paidAt) {
        setMessage("Payment hasn’t been confirmed. Check again before paying a second time.");
        return;
      }
      setOrders([result.order]);
      await reload();
    }
    load().catch(() => {
      if (!signal.aborted)
        setMessage("Couldn’t verify your orders. Check your connection and try again.");
    });
    return () => controller.abort();
  }, [session, orderId, attempt, reload]);
  return (
    <Sheet
      title={orderId ? (orders ? "Test payment confirmed" : "Payment status") : "Test orders"}
      close={close}
    >
      {message ? (
        <>
          <Text style={ui.muted}>{message}</Text>
          <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)}>
            <Text style={ui.accent}>Check again</Text>
          </Pressable>
        </>
      ) : !orders ? (
        <Text style={ui.muted}>{orderId ? "Verifying payment…" : "Loading orders…"}</Text>
      ) : !orders.length ? (
        <Text style={ui.muted}>No test orders yet.</Text>
      ) : (
        orders.map((order) => (
          <View
            key={order.id}
            style={{ backgroundColor: colors.well, borderRadius: 16, padding: 16, gap: 12 }}
          >
            <View style={ui.spread}>
              <Text style={ui.accent}>#{order.id.slice(-8).toUpperCase()}</Text>
              <Text style={ui.muted}>{new Date(order.paidAt).toLocaleDateString()}</Text>
            </View>
            {order.items.map((line) => (
              <View key={line.product} style={[ui.spread, { gap: 10 }]}>
                <Text style={[ui.muted, { flex: 1 }]}>
                  {line.quantity} × {line.name}
                </Text>
                <Text style={ui.label}>{money(line.cents * line.quantity)}</Text>
              </View>
            ))}
            <View
              style={[ui.spread, { borderTopWidth: 1, borderColor: colors.border, paddingTop: 12 }]}
            >
              <Text style={ui.label}>Test total</Text>
              <Text style={ui.title}>{money(order.amount)}</Text>
            </View>
          </View>
        ))
      )}
      {!!orders?.length && (
        <Text style={ui.muted}>No money was charged. These are demo orders only.</Text>
      )}
      <Pressable accessibilityRole="button" style={ui.button} onPress={close}>
        <Text style={ui.buttonText}>Continue shopping</Text>
      </Pressable>
    </Sheet>
  );
}

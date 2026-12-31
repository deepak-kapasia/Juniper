import Ionicons from "@expo/vector-icons/Ionicons";
import type { Line } from "@/hooks/useStorefrontCart";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { isAxiosError } from "axios";
import { type Session, storeRequest } from "@/lib/storeRequest";
import { colors, Sheet, ui } from "./ui";

type Order = {
  id: string;
  amount: number;
  paidAt?: string;
  simulatedAt?: string;
  items: { product: string; name: string; cents: number; quantity: number }[];
};
const money = (cents: number) => "$" + (cents / 100).toFixed(2);

export function CheckoutSheet({
  session,
  revision,
  items,
  back,
  reload,
  showReceipt,
}: {
  session: Session;
  revision: number;
  items: Line[];
  back: () => void;
  reload: () => Promise<void>;
  showReceipt: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [stripe, setStripe] = useState<boolean>();
  const [simulate, setSimulate] = useState(false);
  const [card, setCard] = useState<"visa" | "decline">("visa");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    storeRequest<{ stripe: boolean }>(session, { url: "/checkout/options", signal })
      .then((options) => {
        if (!signal.aborted) setStripe(options.stripe === true);
      })
      .catch(() => {
        if (!signal.aborted) setStripe(false);
      });
    return () => controller.abort();
  }, [session]);
  const demo = simulate || stripe === false;
  const checking = stripe === undefined && !demo;
  const total = items.reduce(
    (sum, row) => sum + Math.round(row.product.price * 100) * row.quantity,
    0,
  );
  async function pay() {
    if (request.current || !items.length || checking) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const result = await storeRequest<{ order?: Order; id?: string }>(session, {
        method: "POST",
        url: demo ? "/checkout/simulate" : "/checkout",
        data: demo ? { revision } : { revision, card },
        signal: controller.signal,
      });
      const orderId = result.order?.id ?? result.id;
      if (!orderId || !/^[0-9a-f]{24}$/.test(orderId)) throw new Error("Missing order ID");
      if (!controller.signal.aborted) showReceipt(orderId);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = isAxiosError(cause) ? cause.response?.status : undefined;
      const code = isAxiosError(cause) ? cause.response?.data?.code : undefined;
      if (!demo && code === "stripe_unavailable") {
        setStripe(false);
        setError("No payment was confirmed. Choose Place demo order to continue.");
      } else if (code === "stripe_attempt") {
        setError(
          "This bag already has a Stripe attempt. Check Orders, then edit your bag to start a new checkout.",
        );
      } else if (status === 402)
        setError("Test card declined. Your bag is saved. Choose Visa to retry.");
      else if (status === 409) {
        await reload();
        back();
      } else setError("Couldn’t confirm your order. Check Orders before trying again.");
      request.current = null;
      setPending(false);
    }
  }
  return (
    <Sheet
      title="Checkout"
      close={() => {
        if (!pending) back();
      }}
    >
      <View style={{ gap: 10 }}>
        {items.map(({ product, quantity }) => (
          <View style={[ui.spread, { gap: 12 }]} key={product._id}>
            <Text style={[ui.label, { flex: 1 }]}>
              {quantity} × {product.name}
            </Text>
            <Text style={ui.label}>{money(Math.round(product.price * 100) * quantity)}</Text>
          </View>
        ))}
        <View
          style={[ui.spread, { borderTopWidth: 1, borderColor: colors.border, paddingTop: 12 }]}
        >
          <Text style={ui.muted}>Total · USD</Text>
          <Text style={ui.title}>{money(total)}</Text>
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <Text style={ui.label}>Checkout method</Text>
        <View
          style={[ui.row, { gap: 6, backgroundColor: colors.well, padding: 5, borderRadius: 16 }]}
        >
          {([false, true] as const).map((isDemo) => {
            const selected = isDemo === demo;
            const label = isDemo ? "Simulated" : "Stripe test";
            return (
              <Pressable
                key={label}
                accessibilityRole="radio"
                accessibilityLabel={label}
                aria-checked={selected}
                disabled={pending || (!isDemo && !stripe)}
                onPress={() => {
                  setSimulate(isDemo);
                  setError("");
                }}
                style={[
                  ui.row,
                  {
                    flex: 1,
                    minHeight: 44,
                    justifyContent: "center",
                    borderRadius: 12,
                    gap: 6,
                    backgroundColor: selected ? colors.panel : "transparent",
                    opacity: !isDemo && stripe === false ? 0.5 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={isDemo ? "flask-outline" : "card-outline"}
                  color={selected ? colors.primary : colors.muted}
                  size={18}
                />
                <Text style={selected ? ui.accent : ui.muted}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={ui.muted} accessibilityLiveRegion="polite">
          {checking
            ? "Checking Stripe availability…"
            : demo
              ? (stripe === false ? "Stripe test payments are unavailable. " : "") +
                "This saves a simulated order and clears your bag. No payment or delivery."
              : "Choose a Stripe test card. No real charge or delivery."}
        </Text>
        {!demo &&
          !checking &&
          (["visa", "decline"] as const).map((option) => {
            const selected = card === option;
            const label = option === "visa" ? "Visa ···· 4242" : "Simulate a decline";
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={label}
                aria-checked={selected}
                disabled={pending}
                onPress={() => {
                  setCard(option);
                  setError("");
                }}
                style={[
                  ui.row,
                  {
                    backgroundColor: colors.well,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: selected ? colors.primary : colors.border,
                    padding: 14,
                  },
                ]}
              >
                <Ionicons
                  name={selected ? "radio-button-on" : "radio-button-off"}
                  color={selected ? colors.primary : colors.muted}
                  size={20}
                />
                <Text style={ui.label}>{label}</Text>
              </Pressable>
            );
          })}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={pending || checking || !items.length}
        onPress={pay}
        style={[ui.button, (pending || checking) && { opacity: 0.55 }]}
      >
        <Text style={ui.buttonText}>
          {checking
            ? "Checking…"
            : demo
              ? pending
                ? "Saving demo order…"
                : "Place demo order · " + money(total)
              : pending
                ? "Confirming with Stripe…"
                : "Pay " + money(total) + " in test mode"}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={pending}
        onPress={back}
        style={{ alignItems: "center", padding: 6 }}
      >
        <Text style={ui.accent}>Back to bag</Text>
      </Pressable>
    </Sheet>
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
      // The URL identifies an order. Only the API can confirm payment.
      const result = await storeRequest<{ order?: Order; pending?: boolean }>(session, {
        url: "/checkout/" + orderId,
        signal,
      });
      if (signal.aborted) return;
      if (!result.order?.paidAt && !result.order?.simulatedAt) {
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
      title={
        !orderId
          ? "Test orders"
          : !orders
            ? "Order status"
            : orders[0].simulatedAt
              ? "Demo order saved"
              : "Test payment confirmed"
      }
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
        <Text style={ui.muted}>{orderId ? "Checking your order…" : "Loading orders…"}</Text>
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
              <Text style={ui.muted}>
                {new Date(order.simulatedAt ?? order.paidAt ?? "").toLocaleDateString()}
              </Text>
            </View>
            <View style={[ui.row, { gap: 6 }]}>
              <Ionicons
                name={order.simulatedAt ? "flask-outline" : "card-outline"}
                size={17}
                color={colors.muted}
              />
              <Text style={ui.muted}>
                {order.simulatedAt ? "Simulated · No payment" : "Stripe test payment"}
              </Text>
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
              <Text style={ui.label}>{order.simulatedAt ? "Demo total" : "Test total"}</Text>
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

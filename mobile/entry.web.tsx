import ProductsGrid from "@/components/ProductsGrid";
import { colors, IconButton, Sheet, ui } from "@/components/catalog/ui";
import { apiCatalog } from "@/hooks/useProducts";
import { useStorefrontCart } from "@/hooks/useStorefrontCart";
import { ClerkProvider, useClerk, useSession } from "@clerk/clerk-react";
import { pagesCatalog } from "@/lib/pagesCatalog";
import type { Product } from "@/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios from "axios";
import { registerRootComponent } from "expo";
import { useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

// The hosted web build uses Clerk for account bags. Local previews work without keys.
const pagesPath = process.env.EXPO_PUBLIC_PAGES_PATH;
const catalogURL = process.env.EXPO_PUBLIC_CATALOG_URL;
const clerkKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const home = window.location.origin + (pagesPath ?? "") + "/";
const loadPage = pagesPath
  ? pagesCatalog(
      pagesPath,
      catalogURL ? apiCatalog(axios.create({ baseURL: catalogURL, timeout: 1800 })) : undefined,
    )
  : apiCatalog(axios.create({ baseURL: "/api", timeout: 10000 }));
const client = new QueryClient();
type Account = {
  session?: NonNullable<ReturnType<typeof useSession>["session"]>;
  loaded: boolean;
  signIn: () => void;
  signOut: () => void;
};

function ClerkStore() {
  const clerk = useClerk();
  const { isLoaded, session } = useSession();
  return (
    <SampleStore
      key={session?.id ?? "guest"}
      account={{
        session: session ?? undefined,
        loaded: isLoaded,
        signIn: () => clerk.openSignIn(),
        signOut: () => void clerk.signOut({ redirectUrl: home }),
      }}
    />
  );
}

type Panel = "bag" | "saved" | Product | null;

function SampleStore({ account }: { account?: Account }) {
  const [panel, setPanel] = useState<Panel>(null);
  const [wishlist, setWishlist] = useState<Product[]>([]);
  const { cart, change, busy, error, reload } = useStorefrontCart(account?.session);
  const locked = busy || !!(error && account?.session);
  const cartCount = cart.reduce((sum, row) => sum + row.quantity, 0);
  const current = (product: Product) =>
    cart.find((row) => row.product._id === product._id)?.quantity ?? 0;
  const toggle = (product: Product) =>
    setWishlist((prev) =>
      prev.some((item) => item._id === product._id)
        ? prev.filter((item) => item._id !== product._id)
        : [...prev, product],
    );

  const add = (product: Product) => {
    void change(product, 1);
    setPanel("bag");
  };
  const close = () => setPanel(null);
  const rows = panel === "bag" ? cart : wishlist.map((product) => ({ product, quantity: 1 }));

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={{ backgroundColor: "#202F25", alignItems: "center" }}>
        <View
          style={[
            ui.spread,
            { width: "100%", maxWidth: 1216, paddingHorizontal: 16, minHeight: 40 },
          ]}
        >
          <Text style={{ color: colors.primary, fontWeight: "500", fontSize: 12 }}>
            Demo store · No real orders
          </Text>
          {account && (
            <View style={ui.row}>
              {account.session && (
                <Text style={[ui.muted, { maxWidth: 76, fontSize: 12 }]} numberOfLines={1}>
                  {account.session.user.firstName || "Signed in"}
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={!account.loaded}
                onPress={account.session ? account.signOut : account.signIn}
                style={{ paddingVertical: 10 }}
              >
                <Text style={ui.accent}>
                  {!account.loaded ? "Guest" : account.session ? "Sign out" : "Sign in"}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
      {locked && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setPanel("bag")}
          style={{ alignItems: "center", padding: 8 }}
        >
          <Text style={ui.accent}>
            {busy ? "Syncing your bag…" : "Bag needs attention · Open bag"}
          </Text>
        </Pressable>
      )}
      <ProductsGrid
        loadPage={loadPage}
        actions={{
          cartCount,
          adding: locked,
          add,
          wishlist,
          toggle,
          details: setPanel,
          openCart: () => setPanel("bag"),
          openWishlist: () => setPanel("saved"),
        }}
      />
      {panel && typeof panel === "object" && (
        <Sheet title={panel.category} close={close}>
          <Image
            source={{ uri: panel.images[0] }}
            style={{ width: "100%", aspectRatio: 1.6, borderRadius: 14 }}
          />
          <Text style={ui.title}>{panel.name}</Text>
          <Text style={ui.muted}>{panel.description}</Text>
          <Text style={ui.label}>
            ${panel.price.toFixed(2)} · {panel.averageRating.toFixed(1)} stars ({panel.totalReviews}{" "}
            reviews)
          </Text>
          <Pressable
            accessibilityRole="button"
            style={[ui.button, panel.stock === 0 && { opacity: 0.5 }]}
            onPress={() => add(panel)}
            disabled={locked || current(panel) >= panel.stock}
          >
            <Text style={ui.buttonText}>
              {!panel.stock
                ? "Sold out"
                : current(panel) >= panel.stock
                  ? "All available units in bag"
                  : "Add to bag"}
            </Text>
          </Pressable>
        </Sheet>
      )}
      {(panel === "bag" || panel === "saved") && (
        <Sheet title={panel === "bag" ? "Shopping bag" : "Saved items"} close={close}>
          {panel === "bag" && (
            <View style={{ gap: 8 }}>
              <Text
                style={error ? { color: colors.danger } : ui.muted}
                accessibilityLiveRegion="polite"
              >
                {busy
                  ? "Syncing your bag…"
                  : error || (account?.session ? "Saved to your account" : "Saved in this browser")}
              </Text>
              {error && account?.session && (
                <Pressable accessibilityRole="button" onPress={reload}>
                  <Text style={ui.accent}>Reload bag</Text>
                </Pressable>
              )}
              {account?.loaded && !account.session && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    close();
                    account.signIn();
                  }}
                >
                  <Text style={ui.accent}>Sign in to sync across devices</Text>
                </Pressable>
              )}
            </View>
          )}
          {!rows.length && (panel !== "bag" || !locked) && (
            <Text style={ui.muted}>
              {panel === "bag"
                ? "Your bag is empty."
                : "Tap the heart on a product to save it here."}
            </Text>
          )}
          {rows.map(({ product, quantity }) => (
            <View key={product._id} style={ui.row}>
              <Image
                source={{ uri: product.images[0] }}
                style={{ width: 64, height: 70, borderRadius: 10 }}
              />
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={ui.label}>{product.name}</Text>
                <Text style={ui.muted}>${(product.price * quantity).toFixed(2)}</Text>
                {panel === "bag" && (
                  <View style={ui.row}>
                    <IconButton
                      disabled={locked}
                      label={`Remove one ${product.name}`}
                      icon={quantity === 1 ? "trash-outline" : "remove"}
                      onPress={() => change(product, -1)}
                    />
                    <Text style={ui.label}>{quantity}</Text>
                    {quantity < product.stock ? (
                      <IconButton
                        disabled={locked}
                        label={`Add one ${product.name}`}
                        icon="add"
                        onPress={() => change(product, 1)}
                      />
                    ) : (
                      <Text style={ui.muted}>Stock limit</Text>
                    )}
                  </View>
                )}
              </View>
              {panel === "saved" && (
                <View style={{ gap: 6 }}>
                  <IconButton
                    label={`Unsave ${product.name}`}
                    icon="heart"
                    onPress={() => toggle(product)}
                  />
                  {product.stock > 0 && (
                    <IconButton
                      label={`Add saved item to bag ${product.name}`}
                      icon="bag-add-outline"
                      onPress={() => add(product)}
                    />
                  )}
                </View>
              )}
            </View>
          ))}
          {panel === "bag" && cartCount > 0 && (
            <View style={ui.spread}>
              <Text style={ui.label}>Subtotal</Text>
              <Text style={ui.title}>
                ${cart.reduce((sum, row) => sum + row.quantity * row.product.price, 0).toFixed(2)}
              </Text>
            </View>
          )}
          <Pressable accessibilityRole="button" style={ui.button} onPress={close}>
            <Text style={ui.buttonText}>Continue shopping</Text>
          </Pressable>
        </Sheet>
      )}
    </View>
  );
}

function Preview() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        {clerkKey && catalogURL ? (
          <ClerkProvider
            publishableKey={clerkKey}
            signInFallbackRedirectUrl={home}
            signUpFallbackRedirectUrl={home}
            afterSignOutUrl={home}
          >
            <ClerkStore />
          </ClerkProvider>
        ) : (
          <SampleStore />
        )}
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

registerRootComponent(Preview);

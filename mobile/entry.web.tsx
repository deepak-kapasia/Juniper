import ProductsGrid from "@/components/ProductsGrid";
import { colors, IconButton, Sheet, ui } from "@/components/catalog/ui";
import { apiCatalog } from "@/hooks/useProducts";
import { pagesCatalog } from "@/lib/pagesCatalog";
import type { Product } from "@/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios from "axios";
import { registerRootComponent } from "expo";
import { useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

// This build only talks to the sample catalog. It never loads native payment or auth SDKs.
const pagesPath = process.env.EXPO_PUBLIC_PAGES_PATH;
const catalogURL = process.env.EXPO_PUBLIC_CATALOG_URL;
const loadPage = pagesPath
  ? pagesCatalog(
      pagesPath,
      catalogURL ? apiCatalog(axios.create({ baseURL: catalogURL, timeout: 1800 })) : undefined,
    )
  : apiCatalog(axios.create({ baseURL: "/api", timeout: 10000 }));
const client = new QueryClient();
type Line = { product: Product; quantity: number };
type Panel = "bag" | "saved" | Product | null;

function SampleStore() {
  const [panel, setPanel] = useState<Panel>(null);
  const [wishlist, setWishlist] = useState<Product[]>([]);
  const [cart, setCart] = useState<Line[]>([]);
  const cartCount = cart.reduce((sum, row) => sum + row.quantity, 0);
  const current = (product: Product) =>
    cart.find((row) => row.product._id === product._id)?.quantity ?? 0;
  const toggle = (product: Product) =>
    setWishlist((prev) =>
      prev.some((item) => item._id === product._id)
        ? prev.filter((item) => item._id !== product._id)
        : [...prev, product],
    );

  function change(product: Product, by: number) {
    const quantity = current(product) + by;
    if (quantity > product.stock) return;
    if (!quantity) setCart(cart.filter((line) => line.product._id !== product._id));
    else if (quantity === 1 && by === 1) setCart([...cart, { product, quantity }]);
    else setCart(cart.map((line) => (line.product._id === product._id ? { product, quantity } : line)));
  }
  const add = (product: Product) => {
    change(product, 1);
    setPanel("bag");
  };
  const close = () => setPanel(null);
  const rows = panel === "bag" ? cart : wishlist.map((product) => ({ product, quantity: 1 }));

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={{ backgroundColor: "#202F25", padding: 7, alignItems: "center" }}>
        <Text style={{ color: colors.primary, fontWeight: "500", fontSize: 12 }}>
          Demo store · Sample inventory · No real orders
        </Text>
      </View>
      <ProductsGrid
        loadPage={loadPage}
        actions={{
          cartCount,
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
            disabled={current(panel) >= panel.stock}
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
          {!rows.length && (
            <Text style={ui.muted}>
              {panel === "bag" ? "Your bag is empty." : "Tap the heart on a product to save it here."}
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
                      label={`Remove one ${product.name}`}
                      icon={quantity === 1 ? "trash-outline" : "remove"}
                      onPress={() => change(product, -1)}
                    />
                    <Text style={ui.label}>{quantity}</Text>
                    {quantity < product.stock ? (
                      <IconButton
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
        <SampleStore />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

registerRootComponent(Preview);

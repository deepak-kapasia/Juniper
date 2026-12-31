import ProductsGrid from "@/components/ProductsGrid";
import SafeScreen from "@/components/SafeScreen";
import { apiCatalog } from "@/hooks/useProducts";
import useCart from "@/hooks/useCart";
import useWishlist from "@/hooks/useWishlist";
import { useApi } from "@/lib/api";
import { router } from "expo-router";
import { Alert } from "react-native";

export default function ShopScreen() {
  const api = useApi();
  const { wishlist, toggleWishlist, isAddingToWishlist, isRemovingFromWishlist } = useWishlist();
  const { cartItemCount, isAddingToCart, addToCart } = useCart();

  return (
    <SafeScreen>
      <ProductsGrid
        loadPage={apiCatalog(api)}
        actions={{
          wishlist,
          cartCount: cartItemCount,
          saving: isAddingToWishlist || isRemovingFromWishlist,
          adding: isAddingToCart,
          details: (product) => router.push(`/product/${product._id}`),
          toggle: (product) => toggleWishlist(product._id),
          openCart: () => router.push("/(tabs)/cart"),
          openWishlist: () => router.push("/(profile)/wishlist"),
          add: (product) =>
            addToCart(
              { productId: product._id, quantity: 1 },
              {
                onSuccess: () => Alert.alert("Added to bag", product.name),
                onError: () =>
                  Alert.alert("Couldn’t add the item", "Check the available stock and try again."),
              },
            ),
        }}
      />
    </SafeScreen>
  );
}

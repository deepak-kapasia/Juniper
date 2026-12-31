import type { Product } from "@/types";
import useProducts, { type CatalogLoader, defaults, sortLabels } from "@/hooks/useProducts";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import ProductCard, { type ProductActions } from "./catalog/ProductCard";
import FilterSheet from "./catalog/FilterSheet";
import { colors, IconButton, ui } from "./catalog/ui";

type Actions = ProductActions & {
  wishlist: Product[];
  cartCount: number;
  openWishlist: () => void;
  openCart: () => void;
};

export default function ProductsGrid({
  loadPage,
  actions,
}: {
  loadPage: CatalogLoader;
  actions: Actions;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [filters, setFilters] = useState(defaults);
  const [editing, setEditing] = useState(false);
  const { query, debouncing } = useProducts(loadPage, search, category, filters);
  const first = query.data?.pages[0];
  const products = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const saved = useMemo(() => new Set(actions.wishlist.map((p) => p._id)), [actions.wishlist]);
  const pending = debouncing || query.isPlaceholderData;
  const priceLabel =
    filters.minPrice || filters.maxPrice
      ? `$${filters.minPrice || "0"}${filters.maxPrice ? " – $" + filters.maxPrice : "+"}`
      : "";
  const modified = !!priceLabel || filters.inStock || filters.sort !== "newest";
  const filtered = modified || !!category || !!search;
  const list = useRef<FlatList<Product>>(null);
  const { width } = useWindowDimensions();
  const columns = width >= 1050 ? 4 : width >= 690 ? 3 : 2;
  const wide = width >= 690;
  const gap = wide ? 20 : 12;
  const gutter = wide ? 32 : 16;
  const gridWidth = Math.min(width, 1216) - gutter * 2;
  const cardWidth = (gridWidth - gap * (columns - 1)) / columns;

  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [filters, category, search]);

  function clear() {
    setSearch("");
    setCategory("");
    setFilters(defaults);
  }

  const searchBar = (
    <View style={[ui.row, wide && { width: "52%" }]}>
      <View style={s.search}>
        <Ionicons name="search-outline" color={colors.muted} size={21} />
        <TextInput
          style={s.input}
          placeholder="Search products"
          accessibilityLabel="Search products"
          placeholderTextColor={colors.muted}
          value={search}
          returnKeyType="search"
          autoCorrect={false}
          maxLength={80}
          autoCapitalize="none"
          onChangeText={setSearch}
        />
        {!!search && (
          <Pressable
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSearch("")}
          >
            <Ionicons name="close-circle" color={colors.muted} size={21} />
          </Pressable>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sort and filter"
        onPress={() => setEditing(true)}
        style={[ui.row, s.filter, modified && { backgroundColor: colors.primary }]}
      >
        <Ionicons name="options-outline" size={21} color={modified ? colors.page : colors.white} />
        {wide && <Text style={modified ? ui.buttonText : ui.label}>Filters</Text>}
      </Pressable>
    </View>
  );

  return (
    <View style={[s.container, { paddingHorizontal: gutter }]}>
      <View style={[ui.spread, { paddingVertical: wide ? 26 : 15 }]}>
        <View style={[ui.row, { gap: 7 }]}>
          <Ionicons name="leaf" size={26} color={colors.primary} />
          <Text style={s.wordmark}>Juniper</Text>
        </View>
        {wide && searchBar}
        <View style={[ui.row, { gap: 12 }]}>
          <IconButton
            icon="heart-outline"
            label="Saved items"
            count={saved.size}
            onPress={actions.openWishlist}
          />
          <IconButton
            icon="bag-handle-outline"
            label="Open bag"
            count={actions.cartCount}
            onPress={actions.openCart}
          />
        </View>
      </View>
      {!wide && searchBar}
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: wide ? 8 : 6, paddingVertical: wide ? 6 : 14 }}
      >
        {["", ...(first?.categories ?? [])].map((value) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityState={{ selected: value === category }}
            onPress={() => setCategory(value)}
            style={[s.chip, !wide && { paddingHorizontal: 10 }, value === category && s.selected]}
          >
            <Text style={[value === category ? ui.buttonText : ui.label, !wide && { fontSize: 13 }]}>
              {value || "All"}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={[ui.spread, { paddingTop: wide ? 24 : 2, paddingBottom: 16 }]}>
        <View style={ui.row}>
          <Text style={ui.title}>{search.trim() ? "Results" : category || "All products"}</Text>
          {pending || query.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            first && (
              <Text accessibilityLiveRegion="polite" style={ui.muted}>
                {first.total} {first.total === 1 ? "item" : "items"}
              </Text>
            )
          )}
        </View>
        {filtered && (
          <Pressable accessibilityRole="button" onPress={clear} hitSlop={7}>
            <Text style={ui.accent}>Clear all</Text>
          </Pressable>
        )}
      </View>
      {modified && (
        <Pressable
          onPress={() => setEditing(true)}
          accessibilityRole="button"
          style={{ paddingBottom: 14 }}
        >
          <Text style={ui.muted}>
            {[sortLabels[filters.sort], priceLabel, filters.inStock && "In stock"]
              .filter(Boolean)
              .join("  ·  ")}
          </Text>
        </Pressable>
      )}
      <FlatList
        ref={list}
        key={columns}
        numColumns={columns}
        data={products}
        style={{ flex: 1, opacity: pending ? 0.55 : 1 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        keyExtractor={(item) => item._id}
        columnWrapperStyle={{ gap }}
        contentContainerStyle={{ gap, paddingBottom: Platform.OS === "web" ? 36 : 135 }}
        onRefresh={() => query.refetch()}
        refreshing={query.isRefetching && !pending}
        renderItem={({ item }) => (
          <ProductCard
            item={item}
            saved={saved.has(item._id)}
            wide={wide}
            cardWidth={cardWidth}
            actions={actions}
          />
        )}
        ListEmptyComponent={
          query.isLoading ? null : (
            <View style={{ alignItems: "center", gap: 12, marginTop: 48 }}>
              <Ionicons
                name={query.isError ? "cloud-offline-outline" : "search-outline"}
                size={34}
                color={colors.muted}
              />
              <Text style={ui.label}>
                {query.isError ? "Couldn’t load products" : "No matching products"}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => (query.isError ? query.refetch() : clear())}
              >
                <Text style={ui.accent}>{query.isError ? "Try again" : "Reset search and filters"}</Text>
              </Pressable>
            </View>
          )
        }
        ListFooterComponent={
          products.length > 0 && (query.hasNextPage || query.isError) ? (
            <Pressable
              accessibilityRole="button"
              disabled={query.isFetching || pending}
              style={[s.chip, { alignSelf: "center" }]}
              onPress={() => (query.isRefetchError ? query.refetch() : query.fetchNextPage())}
            >
              {query.isFetchingNextPage ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Text style={ui.label}>{query.isError ? "Try again" : "Load more"}</Text>
              )}
            </Pressable>
          ) : null
        }
      />
      {editing && (
        <FilterSheet
          filters={filters}
          close={() => setEditing(false)}
          apply={(value) => {
            setFilters(value);
            setEditing(false);
          }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    maxWidth: 1216,
    alignSelf: "center",
    backgroundColor: colors.page,
  },
  wordmark: { fontSize: 27, color: colors.white, fontWeight: "800", letterSpacing: -1.2 },
  search: {
    flex: 1,
    minWidth: 0,
    borderRadius: 15,
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 14,
    height: 48,
  },
  input: { flex: 1, color: colors.white, fontSize: 16, minWidth: 0, height: 42, paddingVertical: 0 },
  filter: {
    backgroundColor: colors.well,
    borderRadius: 15,
    height: 48,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  chip: {
    paddingHorizontal: 17,
    minHeight: 40,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 24,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
});

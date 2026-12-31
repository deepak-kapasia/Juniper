import type { Product } from "@/types";
import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, ui } from "./ui";

export type ProductActions = {
  saving?: boolean;
  adding?: boolean;
  toggle: (product: Product) => void;
  add: (product: Product) => void;
  details: (product: Product) => void;
};

type Props = {
  item: Product;
  saved: boolean;
  wide: boolean;
  cardWidth: number;
  actions: ProductActions;
};

export default memo(function ProductCard({ item, saved, cardWidth, wide, actions }: Props) {
  return (
    <View style={[s.card, { width: cardWidth }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        onPress={() => actions.details(item)}
        style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1, flexGrow: 1 })}
      >
        <Image
          source={{ uri: item.images[0] }}
          resizeMode="cover"
          style={[s.photo, { aspectRatio: wide ? 1.25 : 1 }]}
        />
        <View style={s.info}>
          <View style={ui.spread}>
            <Text style={s.category}>{item.category}</Text>
            <View style={[ui.row, { gap: 3 }]}>
              <Ionicons name="star" color="#FFCA66" size={12} />
              <Text style={s.rating}>{item.averageRating.toFixed(1)}</Text>
            </View>
          </View>
          <Text style={[ui.label, { fontSize: wide ? 17 : 15, lineHeight: 21 }]} numberOfLines={2}>
            {item.name}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${saved ? "Unsave" : "Save"} ${item.name}`}
        disabled={actions.saving}
        onPress={() => actions.toggle(item)}
        hitSlop={4}
        style={s.heart}
      >
        <Ionicons
          name={saved ? "heart" : "heart-outline"}
          size={19}
          color={saved ? "#FF9098" : "#FFF"}
        />
      </Pressable>
      <View style={[ui.spread, { paddingHorizontal: 12, paddingBottom: 12, flexWrap: "wrap", gap: 4 }]}>
        <Text style={[ui.label, { fontSize: wide ? 19 : 16, fontWeight: "700" }]}>
          ${item.price.toFixed(2)}
        </Text>
        {item.stock ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Add ${item.name} to bag`}
            disabled={actions.adding}
            onPress={() => actions.add(item)}
            hitSlop={4}
            style={({ pressed }) => [s.add, (pressed || actions.adding) && { opacity: 0.55 }]}
          >
            <Ionicons name="add" size={23} color={colors.page} />
          </Pressable>
        ) : (
          <Text style={{ color: colors.danger, fontSize: 12 }}>Sold out</Text>
        )}
      </View>
    </View>
  );
});

const s = StyleSheet.create({
  card: { backgroundColor: colors.panel, borderRadius: 18, overflow: "hidden" },
  photo: { width: "100%", backgroundColor: colors.well },
  info: { padding: 12, gap: 6 },
  category: { color: colors.muted, fontSize: 12 },
  rating: { color: colors.white, fontSize: 12, fontWeight: "600" },
  heart: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 19,
    backgroundColor: "#101412AB",
  },
  add: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
});

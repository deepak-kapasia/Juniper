import { defaults, Filters, sortLabels } from "@/hooks/useProducts";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, Switch, Text, TextInput, View } from "react-native";
import { colors, Sheet, ui } from "./ui";

export default function FilterSheet({
  filters,
  apply,
  close,
}: {
  filters: Filters;
  apply: (value: Filters) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(filters);
  const valid = [draft.minPrice, draft.maxPrice].every((v) => !v || /^\d{1,9}(\.\d{1,2})?$/.test(v));
  const reversed = draft.maxPrice !== "" && Number(draft.minPrice) > Number(draft.maxPrice);
  const error = !valid
    ? "Enter non-negative amounts with up to two decimal places."
    : reversed
      ? "Maximum price must be at least the minimum."
      : "";

  return (
    <Sheet title="Sort & filter" close={close}>
      <View>
        {(Object.keys(sortLabels) as Filters["sort"][]).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="radio"
            accessibilityState={{ checked: draft.sort === key }}
            onPress={() => setDraft({ ...draft, sort: key })}
            style={[ui.spread, { minHeight: 44 }]}
          >
            <Text style={draft.sort === key ? ui.accent : ui.label}>{sortLabels[key]}</Text>
            <Ionicons
              name={draft.sort === key ? "radio-button-on" : "radio-button-off"}
              size={21}
              color={draft.sort === key ? colors.primary : colors.muted}
            />
          </Pressable>
        ))}
      </View>
      <Text style={ui.label}>Price range (USD)</Text>
      <View style={ui.row}>
        {(["minPrice", "maxPrice"] as const).map((key) => (
          <TextInput
            key={key}
            value={draft[key]}
            keyboardType="decimal-pad"
            maxLength={12}
            placeholder={key === "minPrice" ? "Min" : "Max"}
            placeholderTextColor={colors.muted}
            accessibilityLabel={key === "minPrice" ? "Minimum price" : "Maximum price"}
            onChangeText={(text) => setDraft({ ...draft, [key]: text.replace(",", ".") })}
            style={{
              flex: 1,
              minWidth: 0,
              padding: 14,
              backgroundColor: colors.well,
              color: colors.white,
              borderWidth: 1,
              borderRadius: 12,
              borderColor: error ? colors.danger : colors.border,
              fontSize: 16,
            }}
          />
        ))}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      )}
      <View style={[ui.spread, { minHeight: 44 }]}>
        <Text style={ui.label}>In stock only</Text>
        <Switch
          value={draft.inStock}
          accessibilityLabel="In stock only"
          onValueChange={(inStock) => setDraft({ ...draft, inStock })}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={colors.white}
        />
      </View>
      <View style={[ui.row, { gap: 22 }]}>
        <Pressable accessibilityRole="button" onPress={() => setDraft(defaults)} style={{ padding: 10 }}>
          <Text style={ui.label}>Reset</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!!error}
          accessibilityState={{ disabled: !!error }}
          onPress={() => apply(draft)}
          style={[ui.button, { flex: 1, opacity: error ? 0.45 : 1 }]}
        >
          <Text style={ui.buttonText}>Apply filters</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

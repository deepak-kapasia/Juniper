import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps, ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const colors = {
  page: "#121413",
  panel: "#1E211F",
  well: "#292D2A",
  border: "#393D3A",
  primary: "#A9F1B6",
  white: "#F6F7F4",
  muted: "#A9B0AB",
  danger: "#FF9A90",
};
export const ui = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  spread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.white, fontWeight: "700", fontSize: 22, letterSpacing: -0.7 },
  label: { color: colors.white, fontWeight: "600", fontSize: 15 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  accent: { color: colors.primary, fontWeight: "600" },
  round: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.well,
  },
  button: {
    paddingHorizontal: 22,
    minHeight: 48,
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.primary,
  },
  buttonText: { color: colors.page, fontWeight: "700", fontSize: 15 },
});

type Icon = ComponentProps<typeof Ionicons>["name"];

export function IconButton({
  icon,
  label,
  onPress,
  count = 0,
  disabled = false,
  active = false,
}: {
  icon: Icon;
  label: string;
  onPress: () => void;
  count?: number;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        ui.round,
        active && { backgroundColor: colors.primary },
        (pressed || disabled) && { opacity: 0.7 },
      ]}
    >
      <Ionicons name={icon} size={21} color={active ? colors.page : colors.white} />
      {count > 0 && (
        <View
          style={{
            position: "absolute",
            right: -3,
            top: -4,
            paddingHorizontal: 5,
            minWidth: 19,
            height: 19,
            justifyContent: "center",
            alignItems: "center",
            borderRadius: 10,
            backgroundColor: colors.primary,
          }}
        >
          <Text style={{ color: colors.page, fontWeight: "700", fontSize: 11 }}>{count}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{
          flex: 1,
          paddingTop: insets.top + 16,
          justifyContent: Platform.OS === "web" ? "center" : "flex-end",
          alignItems: "center",
        }}
      >
        <Pressable
          accessibilityLabel="Dismiss"
          style={[StyleSheet.absoluteFill, { backgroundColor: "#030805B8" }]}
          onPress={close}
        />
        <View
          accessibilityViewIsModal
          style={{
            width: "100%",
            maxWidth: 480,
            maxHeight: "96%",
            overflow: "hidden",
            backgroundColor: colors.panel,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            borderRadius: Platform.OS === "web" ? 26 : 0,
            paddingHorizontal: 22,
            paddingTop: 17,
            paddingBottom: insets.bottom + 20,
          }}
        >
          <View style={[ui.spread, { marginBottom: 14 }]}>
            <Text style={ui.title}>{title}</Text>
            <IconButton icon="close" label="Close" onPress={close} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 16, paddingBottom: 2 }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

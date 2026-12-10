import { Text, StyleSheet, Pressable } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useRouter } from "expo-router";
import { spacing, radius, fontSize } from "../../lib/theme";

export function ExportUpsellBanner() {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <Pressable
      style={styles.upsellBanner}
      onPress={() => router.push("/(app)/paywall")}
      accessibilityRole="button"
      accessibilityLabel={t("guestExportIndicator.upsellLabel")}
    >
      <Feather name="zap" size={14} color="#92400E" />
      <Text style={styles.upsellText}>{t("guestExportIndicator.upsellText")}</Text>
      <Feather name="chevron-right" size={14} color="#92400E" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  upsellBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: "#FEF3C7",
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: "#FCD34D",
  },
  upsellText: {
    flex: 1,
    fontSize: fontSize.sm,
    color: "#92400E",
    fontWeight: "500",
  },
});

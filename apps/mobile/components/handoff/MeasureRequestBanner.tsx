import { View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { useMeasureRequest, clearMeasureRequest } from "../../stores/measure-request-store";
import { openSwimHub } from "../../lib/handoff/open-swimhub";
import { colors, spacing, radius, fontSize } from "../../lib/theme";

/** SwimHub から計測を頼まれているときの「計測中・キャンセルして戻る」バナー */
export function MeasureRequestBanner() {
  const { t } = useTranslation();
  const request = useMeasureRequest();
  if (!request) return null;

  const cancel = () => {
    clearMeasureRequest();
    void openSwimHub(request.returnUrl, t("handoff.swimHubNotInstalled"));
  };

  return (
    <View style={styles.banner}>
      <Text style={styles.text}>{t("handoff.measuringForSwimHub")}</Text>
      <Pressable onPress={cancel} hitSlop={8}>
        <Text style={styles.cancel}>{t("handoff.cancelAndReturn")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    backgroundColor: colors.primaryMuted,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    margin: spacing.sm,
  },
  text: { fontSize: fontSize.sm, color: colors.text, fontWeight: "600", flexShrink: 1 },
  cancel: { fontSize: fontSize.sm, color: colors.primary, fontWeight: "600" },
});

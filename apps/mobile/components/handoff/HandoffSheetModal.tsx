import { Modal, View, Text, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import type { HandoffSheet } from "../../hooks/useSwimHubHandoff";
import { colors, spacing, radius, fontSize } from "../../lib/theme";

interface Props {
  sheet: HandoffSheet | null;
  /** SwimHub からの計測要求があるとき、ログインのシートに「ログインせずに戻る」を出す */
  hasMeasureRequest: boolean;
  onClose: () => void;
  onLogin: () => void;
  onReturnWithoutLogin: () => void;
  onUpgrade: () => void;
  onSendWithoutVideo: () => void;
  onRetry: () => void;
}

/** 書き出し完了画面から SwimHub へ送るときの案内・選択肢 */
export function HandoffSheetModal(props: Props) {
  const { t } = useTranslation();
  const { sheet } = props;

  const primary = (label: string, onPress: () => void) => (
    <Pressable style={styles.primaryBtn} onPress={onPress}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
  const secondary = (label: string, onPress: () => void) => (
    <Pressable style={styles.secondaryBtn} onPress={onPress}>
      <Text style={styles.secondaryText}>{label}</Text>
    </Pressable>
  );
  const close = (label: string) => (
    <Pressable style={styles.closeBtn} onPress={props.onClose}>
      <Text style={styles.closeText}>{label}</Text>
    </Pressable>
  );

  let content: React.ReactNode = null;
  if (sheet === "login") {
    content = (
      <>
        <Text style={styles.title}>{t("handoff.loginRequiredTitle")}</Text>
        <Text style={styles.message}>{t("handoff.loginRequiredMessage")}</Text>
        {primary(t("handoff.login"), props.onLogin)}
        {props.hasMeasureRequest && secondary(t("handoff.returnWithoutLogin"), props.onReturnWithoutLogin)}
        {close(t("common.close"))}
      </>
    );
  } else if (sheet === "premium") {
    content = (
      <>
        <Text style={styles.title}>{t("handoff.premiumVideoTitle")}</Text>
        <Text style={styles.message}>{t("handoff.premiumVideoMessage")}</Text>
        {primary(t("handoff.upgradeToPremium"), props.onUpgrade)}
        {secondary(t("handoff.sendWithoutVideo"), props.onSendWithoutVideo)}
        {close(t("common.close"))}
      </>
    );
  } else if (sheet === "tooLarge") {
    content = (
      <>
        <Text style={styles.message}>{t("handoff.videoTooLarge")}</Text>
        {primary(t("handoff.sendWithoutVideo"), props.onSendWithoutVideo)}
        {close(t("common.close"))}
      </>
    );
  } else if (sheet === "failed") {
    content = (
      <>
        <Text style={styles.title}>{t("handoff.uploadFailed")}</Text>
        {primary(t("handoff.retry"), props.onRetry)}
        {secondary(t("handoff.sendWithoutVideo"), props.onSendWithoutVideo)}
        {close(t("common.close"))}
      </>
    );
  } else if (sheet === "notReflected") {
    content = (
      <>
        <Text style={styles.message}>{t("handoff.premiumNotReflected")}</Text>
        {primary(t("handoff.sendWithoutVideo"), props.onSendWithoutVideo)}
        {close(t("common.close"))}
      </>
    );
  }

  return (
    <Modal visible={sheet !== null} transparent animationType="fade" onRequestClose={props.onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>{content}</View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.text,
    textAlign: "center",
  },
  message: {
    fontSize: fontSize.sm,
    color: colors.muted,
    textAlign: "center",
    lineHeight: 20,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryText: { fontSize: 15, fontWeight: "700", color: colors.white },
  secondaryBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  secondaryText: { fontSize: 15, fontWeight: "600", color: colors.text },
  closeBtn: { paddingVertical: spacing.sm, alignItems: "center" },
  closeText: { fontSize: fontSize.sm, color: colors.muted, fontWeight: "500" },
});

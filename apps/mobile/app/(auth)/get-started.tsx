import { useState } from "react";
import { View, Text, Pressable, StyleSheet, Image } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useGoogleAuth } from "../../hooks/useGoogleAuth";
import { useAppleAuth } from "../../hooks/useAppleAuth";
import { GoogleLoginButton } from "../../components/auth/GoogleLoginButton";
import { AppleLoginButton } from "../../components/auth/AppleLoginButton";
import { LastUsedBadge } from "../../components/auth/LastUsedBadge";
import { LegalAgreement } from "../../components/auth/LegalAgreement";
import { loadLastLoginMethod, type LoginMethod } from "../../lib/lastLoginMethod";
import { useMeasureRequest, clearMeasureRequest } from "../../stores/measure-request-store";
import { openSwimHub } from "../../lib/handoff/open-swimhub";
import { colors, spacing, radius, fontSize } from "../../lib/theme";

export default function GetStartedScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const measureRequest = useMeasureRequest();
  const {
    signInWithGoogle,
    loading: googleLoading,
    error: googleError,
    clearError: clearGoogleError,
  } = useGoogleAuth();
  const {
    signInWithApple,
    loading: appleLoading,
    error: appleError,
    clearError: clearAppleError,
    isAvailable: isAppleAvailable,
  } = useAppleAuth();
  // MMKV は同期読み出しなので初期値で読む
  const [lastLoginMethod] = useState<LoginMethod | null>(loadLastLoginMethod);

  const isLoading = googleLoading || appleLoading;
  const displayError = googleError || appleError;
  // バッジは読み上げ対象外のため、該当ボタンの読み上げラベルに「直近で利用」を含める
  const a11yLabel = (method: LoginMethod, label: string) =>
    lastLoginMethod === method ? `${label}, ${t("auth.loginMethod.lastUsed")}` : label;

  const clearErrors = () => {
    clearGoogleError();
    clearAppleError();
  };

  const handleGoogle = async () => {
    clearErrors();
    await signInWithGoogle();
  };

  const handleApple = async () => {
    clearErrors();
    await signInWithApple();
  };

  const cancelMeasureRequest = () => {
    if (!measureRequest) return;
    clearMeasureRequest();
    void openSwimHub(measureRequest.returnUrl, t("handoff.swimHubNotInstalled"));
  };

  return (
    <SafeAreaView style={styles.container} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        {router.canGoBack() && (
          <Pressable
            style={styles.backButton}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            testID="get-started-back-button"
          >
            <Ionicons name="arrow-back" size={24} color={colors.text} />
          </Pressable>
        )}
      </View>

      <View style={styles.content}>
        <View style={styles.titleContainer}>
          <Image
            source={require("../../assets/icon.png")}
            style={styles.appIcon}
            accessibilityRole="image"
            accessibilityLabel="SwimHub Timer"
          />
          <Text style={styles.title}>{t("auth.entry.title")}</Text>
        </View>

        <View style={styles.crossAppNotice}>
          <Ionicons name="information-circle-outline" size={16} color={colors.primary} />
          <Text style={styles.crossAppNoticeText}>{t("auth.entry.crossAppNotice")}</Text>
        </View>

        {measureRequest && (
          <View style={styles.measureRequestRow}>
            <Text style={styles.measureRequestText} testID="get-started-measure-request-notice">
              {t("handoff.measureRequestLoginNotice")}
            </Text>
            <Pressable
              onPress={cancelMeasureRequest}
              hitSlop={8}
              accessibilityRole="button"
              testID="get-started-measure-request-cancel"
            >
              <Text style={styles.measureRequestCancel}>{t("handoff.cancelAndReturn")}</Text>
            </Pressable>
          </View>
        )}

        {displayError && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{displayError}</Text>
          </View>
        )}

        <View style={styles.buttonGroup}>
          {isAppleAvailable && (
            <View>
              <AppleLoginButton
                onPress={handleApple}
                loading={appleLoading}
                disabled={isLoading}
                label={t("auth.entry.withApple")}
                accessibilityLabel={a11yLabel("apple", t("auth.entry.withApple"))}
              />
              {lastLoginMethod === "apple" && <LastUsedBadge testID="login-last-used-apple" />}
            </View>
          )}

          <View>
            <GoogleLoginButton
              onPress={handleGoogle}
              loading={googleLoading}
              disabled={isLoading}
              label={t("auth.entry.withGoogle")}
              accessibilityLabel={a11yLabel("google", t("auth.entry.withGoogle"))}
            />
            {lastLoginMethod === "google" && <LastUsedBadge testID="login-last-used-google" />}
          </View>

          <View>
            <Pressable
              style={({ pressed }) => [
                styles.emailButton,
                isLoading && styles.buttonDisabled,
                pressed && !isLoading && styles.emailButtonPressed,
              ]}
              onPress={() => {
                clearErrors();
                router.push("/(auth)/email");
              }}
              disabled={isLoading}
              accessibilityRole="button"
              accessibilityLabel={a11yLabel("email", t("auth.entry.withEmail"))}
              testID="login-email-method-button"
            >
              <View style={styles.buttonContent}>
                <Ionicons name="mail-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.emailButtonText}>{t("auth.entry.withEmail")}</Text>
              </View>
            </Pressable>
            {lastLoginMethod === "email" && <LastUsedBadge testID="login-last-used-email" />}
          </View>
        </View>
      </View>

      <View style={styles.legalContainer}>
        <LegalAgreement />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    minHeight: 56,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    justifyContent: "center",
  },
  titleContainer: {
    alignItems: "center",
    marginBottom: spacing.xl,
  },
  appIcon: {
    width: 180,
    height: 180,
  },
  title: {
    fontSize: 28,
    // web のヘッダーと同じブランドのフォント (_layout で読み込む)
    fontFamily: "ChakraPetch_700Bold",
    color: colors.text,
    textAlign: "center",
  },
  crossAppNotice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.primaryMuted,
    borderColor: colors.primaryBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  crossAppNoticeText: {
    flex: 1,
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  errorContainer: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  errorText: {
    color: colors.destructive,
    fontSize: fontSize.sm,
    lineHeight: 20,
  },
  buttonGroup: {
    gap: spacing.md,
  },
  buttonContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  emailButton: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  emailButtonPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  emailButtonText: {
    color: colors.textSecondary,
    fontSize: 16,
    fontWeight: "500",
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  measureRequestRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  measureRequestText: {
    flex: 1,
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  measureRequestCancel: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontWeight: "600",
  },
  legalContainer: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
});

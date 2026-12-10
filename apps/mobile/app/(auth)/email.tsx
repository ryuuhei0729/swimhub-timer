import { useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  Platform,
  KeyboardAvoidingView,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useEmailAuth } from "../../hooks/useEmailAuth";
import { LegalAgreement } from "../../components/auth/LegalAgreement";
import { colors, spacing, radius, fontSize } from "../../lib/theme";
import { validatePassword, type PasswordChecks } from "../../utils/validatePassword";

const PASSWORD_MIN_LENGTH = 6;

type Mode = "signup" | "login";

export default function EmailAuthScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { signInWithEmail, signUpWithEmail, loading, error: authError, clearError } = useEmailAuth();

  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);

  const passwordValidation = useMemo(() => validatePassword(password), [password]);
  const error = localError || authError;

  // メールアドレスは残し、パスワードとエラーは消す
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setPassword("");
    setLocalError(null);
    setConfirmationSent(false);
    clearError();
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(auth)/get-started");
    }
  };

  const handleLogin = async () => {
    setLocalError(null);
    clearError();

    if (!email.trim()) {
      setLocalError(t("auth.emailPlaceholder"));
      return;
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
      setLocalError(t("auth.errors.passwordTooShort", { minLength: PASSWORD_MIN_LENGTH }));
      return;
    }

    await signInWithEmail(email, password);
  };

  const handleSignup = async () => {
    setLocalError(null);
    clearError();
    setConfirmationSent(false);

    if (!name.trim()) {
      setLocalError(t("auth.errors.nameRequired"));
      return;
    }
    if (!email.trim()) {
      setLocalError(t("auth.emailPlaceholder"));
      return;
    }
    const checks = passwordValidation.checks;
    if (!checks.minLength) {
      setLocalError(t("auth.errors.passwordTooShort", { minLength: PASSWORD_MIN_LENGTH }));
      return;
    }
    if (!checks.lowercase) {
      setLocalError(t("auth.errors.passwordMissingLowercase"));
      return;
    }
    if (!checks.uppercase) {
      setLocalError(t("auth.errors.passwordMissingUppercase"));
      return;
    }
    if (!checks.digit) {
      setLocalError(t("auth.errors.passwordMissingDigit"));
      return;
    }
    if (!checks.symbol) {
      setLocalError(t("auth.errors.passwordMissingSymbol"));
      return;
    }

    const success = await signUpWithEmail(email, password, name.trim());
    if (success) {
      setConfirmationSent(true);
    }
  };

  const tabs: { mode: Mode; label: string; testID: string }[] = [
    { mode: "login", label: t("auth.emailAuth.tabLogin"), testID: "email-auth-tab-login" },
    { mode: "signup", label: t("auth.emailAuth.tabSignup"), testID: "email-auth-tab-signup" },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Pressable
          style={styles.backButton}
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
          testID="email-auth-back-button"
        >
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>{t("auth.emailAuth.title")}</Text>

          <View style={styles.segment}>
            {tabs.map((tab) => {
              const selected = mode === tab.mode;
              return (
                <Pressable
                  key={tab.mode}
                  style={[styles.segmentTab, selected && styles.segmentTabSelected]}
                  onPress={() => switchMode(tab.mode)}
                  disabled={loading}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  accessibilityLabel={tab.label}
                  testID={tab.testID}
                >
                  <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {error && (
            <View style={styles.errorContainer}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {mode === "signup" && confirmationSent ? (
            <View>
              <View style={styles.confirmationContainer} testID="signup-confirmation-sent">
                <Text style={styles.confirmationText}>{t("auth.confirmationSent")}</Text>
              </View>
              <Pressable
                style={styles.submitButton}
                onPress={() => switchMode("login")}
                accessibilityRole="button"
                accessibilityLabel={t("auth.emailAuth.backToLogin")}
                testID="signup-back-to-login-button"
              >
                <Text style={styles.submitButtonText}>{t("auth.emailAuth.backToLogin")}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.form}>
              {mode === "signup" && (
                <View style={styles.inputGroup}>
                  <Text style={styles.label}>{t("auth.nameLabel")}</Text>
                  <TextInput
                    style={styles.input}
                    placeholder={t("auth.namePlaceholder")}
                    placeholderTextColor="#9CA3AF"
                    value={name}
                    onChangeText={setName}
                    autoCapitalize="words"
                    textContentType="name"
                    editable={!loading}
                    accessibilityLabel={t("auth.nameLabel")}
                    testID="signup-name-input"
                  />
                </View>
              )}

              <View style={styles.inputGroup}>
                <Text style={styles.label}>{t("auth.email")}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="your@email.com"
                  placeholderTextColor="#9CA3AF"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  editable={!loading}
                  accessibilityLabel={t("auth.email")}
                  testID="login-email-input"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.label}>{t("auth.passwordPlaceholder")}</Text>
                <TextInput
                  style={styles.input}
                  placeholder={t("auth.passwordPlaceholder")}
                  placeholderTextColor="#9CA3AF"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoComplete="password"
                  textContentType={mode === "signup" ? "newPassword" : "password"}
                  editable={!loading}
                  accessibilityLabel={t("auth.passwordPlaceholder")}
                  testID="login-password-input"
                />
                {mode === "signup" && <PasswordRequirementsList checks={passwordValidation.checks} />}
              </View>

              {mode === "login" && (
                <Pressable
                  style={styles.forgotPasswordLink}
                  onPress={() => router.push("/(auth)/forgot-password")}
                  accessibilityRole="button"
                  accessibilityLabel={t("auth.forgotPasswordLink")}
                  testID="login-forgot-password-link"
                >
                  <Text style={styles.forgotPasswordLinkText}>{t("auth.forgotPasswordLink")}</Text>
                </Pressable>
              )}

              {mode === "login" ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.submitButton,
                    loading && styles.submitButtonDisabled,
                    pressed && !loading && styles.submitButtonPressed,
                  ]}
                  onPress={handleLogin}
                  disabled={loading || !email || !password}
                  accessibilityRole="button"
                  accessibilityLabel={t("auth.emailAuth.submitLogin")}
                  accessibilityState={{ busy: loading }}
                  testID="login-submit-button"
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitButtonText}>{t("auth.emailAuth.submitLogin")}</Text>
                  )}
                </Pressable>
              ) : (
                <Pressable
                  style={({ pressed }) => [
                    styles.submitButton,
                    loading && styles.submitButtonDisabled,
                    pressed && !loading && styles.submitButtonPressed,
                  ]}
                  onPress={handleSignup}
                  disabled={loading || !name || !email || !password}
                  accessibilityRole="button"
                  accessibilityLabel={t("auth.emailAuth.submitSignup")}
                  accessibilityState={{ busy: loading }}
                  testID="signup-submit-button"
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitButtonText}>{t("auth.emailAuth.submitSignup")}</Text>
                  )}
                </Pressable>
              )}
            </View>
          )}

          {mode === "signup" && (
            <View style={styles.legalContainer}>
              <LegalAgreement />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function PasswordRequirementsList({ checks }: { checks: PasswordChecks }) {
  const { t } = useTranslation();
  const items: { key: keyof PasswordChecks; label: string }[] = [
    { key: "minLength", label: t("auth.passwordRequirements.minLength") },
    { key: "lowercase", label: t("auth.passwordRequirements.lowercase") },
    { key: "uppercase", label: t("auth.passwordRequirements.uppercase") },
    { key: "digit", label: t("auth.passwordRequirements.digit") },
    { key: "symbol", label: t("auth.passwordRequirements.symbol") },
  ];
  return (
    <View style={styles.requirements}>
      <Text style={styles.requirementsTitle}>{t("auth.passwordRequirements.title")}</Text>
      {items.map(({ key, label }) => {
        const met = checks[key];
        return (
          <View key={key} style={styles.requirementRow}>
            <Ionicons
              name={met ? "checkmark-circle" : "ellipse-outline"}
              size={14}
              color={met ? "#10B981" : "#9CA3AF"}
            />
            <Text style={[styles.requirementText, met && styles.requirementTextMet]}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xl,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: "bold",
    color: colors.text,
    marginBottom: spacing.md,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: colors.primaryMuted,
    borderRadius: radius.md,
    padding: 3,
    marginBottom: spacing.lg,
  },
  segmentTab: {
    flex: 1,
    alignItems: "center",
    paddingVertical: spacing.sm,
    borderRadius: radius.sm + 2,
  },
  segmentTabSelected: {
    backgroundColor: colors.surface,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: "500",
    color: colors.muted,
  },
  segmentTextSelected: {
    fontWeight: "700",
    color: colors.primary,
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
  confirmationContainer: {
    backgroundColor: colors.primaryMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  confirmationText: {
    color: colors.primary,
    fontSize: fontSize.sm,
    textAlign: "center",
  },
  form: {
    gap: spacing.lg,
  },
  inputGroup: {
    gap: spacing.xs,
  },
  label: {
    fontSize: fontSize.sm,
    fontWeight: "500",
    color: colors.textSecondary,
  },
  input: {
    height: 52,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    fontSize: fontSize.md,
    color: colors.text,
  },
  forgotPasswordLink: {
    alignSelf: "flex-end",
    marginTop: -spacing.sm,
  },
  forgotPasswordLinkText: {
    color: colors.primary,
    fontSize: fontSize.sm,
    fontWeight: "500",
  },
  submitButton: {
    backgroundColor: colors.primary,
    borderRadius: radius.lg,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  submitButtonDisabled: {
    opacity: 0.5,
  },
  submitButtonPressed: {
    backgroundColor: "#1D4ED8",
  },
  submitButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "600",
  },
  legalContainer: {
    paddingVertical: spacing.xl,
  },
  requirements: {
    marginTop: spacing.xs,
    gap: 4,
  },
  requirementsTitle: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    fontWeight: "500",
    marginBottom: 2,
  },
  requirementRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  requirementText: {
    fontSize: fontSize.xs,
    color: "#9CA3AF",
  },
  requirementTextMet: {
    color: "#10B981",
  },
});

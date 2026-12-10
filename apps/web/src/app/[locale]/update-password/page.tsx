"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { SwimHubTimerIcon } from "@/components/icons/SwimHubTimerIcon";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { AuthErrorBanner } from "@/components/auth/AuthErrorBanner";
import { PasswordRequirementsList } from "@/components/auth/PasswordRequirementsList";
import { formatAuthError, getPasswordPolicyError } from "@/lib/authErrors";
import { validatePassword } from "@/lib/passwordValidator";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const INPUT_CLASS =
  "w-full py-3 px-4 border border-border rounded-lg text-sm bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50";

export default function UpdatePasswordPage() {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  const router = useRouter();
  const params = useParams();
  const locale = (params.locale as string) || "ja";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const passwordValidation = useMemo(() => validatePassword(password), [password]);

  // 再設定のリンクを通っていない (セッションが無い) 人は入口へ送る
  useEffect(() => {
    if (!loading && !user) {
      router.replace(`/${locale}/login`);
    }
  }, [user, loading, router, locale]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const policyError = getPasswordPolicyError(passwordValidation.checks, t);
    if (policyError) {
      setError(policyError);
      return;
    }
    if (password !== confirmPassword) {
      setError(t("auth.errors.passwordMismatch"));
      return;
    }
    try {
      setSubmitting(true);
      setError(null);
      const supabase = getSupabaseBrowserClient()!;
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      router.replace(`/${locale}`);
    } catch (err: unknown) {
      setError(formatAuthError(err, "signin", t));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <LoadingSpinner size="lg" message={t("import.loading")} />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md w-full space-y-6 bg-card p-6 sm:p-8 md:p-10 rounded-2xl shadow-xl">
        <div className="text-center flex flex-col items-center">
          <SwimHubTimerIcon className="w-20 h-20 mx-auto mb-4" />
          <h1 className="text-xl sm:text-2xl font-extrabold text-foreground mb-2">
            {t("auth.resetPassword.title")}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">{t("auth.resetPassword.subtitle")}</p>
        </div>

        {error && <AuthErrorBanner message={error} />}

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t("auth.resetPassword.newPasswordLabel")}
            aria-label={t("auth.resetPassword.newPasswordLabel")}
            required
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder={t("auth.resetPassword.confirmPasswordLabel")}
            aria-label={t("auth.resetPassword.confirmPasswordLabel")}
            required
            disabled={submitting}
            className={INPUT_CLASS}
          />
          <PasswordRequirementsList checks={passwordValidation.checks} t={t} />
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 rounded-lg text-sm font-medium text-white bg-primary hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
          >
            {t("auth.resetPassword.submit")}
          </button>
        </form>
      </div>
    </div>
  );
}

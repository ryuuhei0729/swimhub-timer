"use client";

import { Suspense, useEffect, useId, useState } from "react";
import { useRouter, useSearchParams, useParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { SwimHubTimerIcon } from "@/components/icons/SwimHubTimerIcon";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { LastUsedBadge } from "@/components/auth/LastUsedBadge";
import { AuthErrorBanner } from "@/components/auth/AuthErrorBanner";
import { TermsAgreement } from "@/components/auth/TermsAgreement";
import { getLastLoginMethod, type LoginMethod } from "@/lib/lastLoginMethod";
import { getErrorFromCode } from "@/lib/authErrors";

function LoginPageContent() {
  const { t } = useTranslation();
  const { user, loading, signInWithGoogle, signInWithApple } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams();
  const locale = (params.locale as string) || "ja";

  const rawError = searchParams.get("error");
  const [error, setError] = useState<string | null>(
    rawError ? getErrorFromCode(rawError, t) : null,
  );
  const [submitting, setSubmitting] = useState(false);

  // Cookie はクライアントでしか読めないため、ハイドレーション後に反映する
  const [lastLoginMethod, setLastLoginMethodState] = useState<LoginMethod | null>(null);
  const badgeIdPrefix = useId();
  const badgeId = (method: LoginMethod) => `${badgeIdPrefix}-last-used-${method}`;
  const describedBy = (method: LoginMethod) =>
    lastLoginMethod === method ? badgeId(method) : undefined;

  useEffect(() => {
    // 非同期コールバック経由で setState を呼ぶことで set-state-in-effect を回避
    Promise.resolve().then(() => setLastLoginMethodState(getLastLoginMethod()));
  }, []);

  useEffect(() => {
    if (!loading && user) {
      router.replace(`/${locale}`);
    }
  }, [user, loading, router, locale]);

  const handleGoogleSignIn = async () => {
    try {
      setSubmitting(true);
      setError(null);
      await signInWithGoogle();
    } catch {
      setError(t("auth.errors.generic"));
      setSubmitting(false);
    }
  };

  const handleAppleSignIn = async () => {
    try {
      setSubmitting(true);
      setError(null);
      await signInWithApple();
    } catch {
      setError(t("auth.errors.appleLoginFailed"));
      setSubmitting(false);
    }
  };

  if (loading) {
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
          <SwimHubTimerIcon className="w-28 h-28 mx-auto mb-4" />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground mb-2 font-(family-name:--font-chakra-petch)">
            {t("auth.entry.title")}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">{t("auth.entry.crossAppNotice")}</p>
        </div>

        {error && <AuthErrorBanner message={error} />}

        <div className="space-y-3">
          <div className="relative">
            <button
              type="button"
              onClick={handleAppleSignIn}
              disabled={submitting}
              aria-describedby={describedBy("apple")}
              className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-lg text-sm font-medium text-white bg-black hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-500 disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
              </svg>
              {t("auth.entry.withApple")}
            </button>
            {lastLoginMethod === "apple" && (
              <LastUsedBadge id={badgeId("apple")} testId="last-used-badge-apple" />
            )}
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={submitting}
              aria-describedby={describedBy("google")}
              className="w-full flex items-center justify-center gap-3 py-3 px-4 border border-border rounded-lg text-sm font-medium text-foreground bg-card hover:bg-muted focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
              {t("auth.entry.withGoogle")}
            </button>
            {lastLoginMethod === "google" && (
              <LastUsedBadge id={badgeId("google")} testId="last-used-badge-google" />
            )}
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => router.push(`/${locale}/login/email`)}
              disabled={submitting}
              aria-describedby={describedBy("email")}
              className="w-full py-3 px-4 rounded-lg text-sm font-medium text-white bg-primary hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              {t("auth.entry.withEmail")}
            </button>
            {lastLoginMethod === "email" && (
              <LastUsedBadge id={badgeId("email")} testId="last-used-badge-email" />
            )}
          </div>
        </div>

        <TermsAgreement />
      </div>
    </div>
  );
}

// useSearchParams はプリレンダー時に Suspense 境界が必須
// (I18nProvider が SSR でも children を描画するようになり顕在化)
export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}

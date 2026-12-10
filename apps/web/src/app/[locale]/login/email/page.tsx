"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { SwimHubTimerIcon } from "@/components/icons/SwimHubTimerIcon";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { AuthErrorBanner } from "@/components/auth/AuthErrorBanner";
import { PasswordRequirementsList } from "@/components/auth/PasswordRequirementsList";
import { TermsAgreement } from "@/components/auth/TermsAgreement";
import { PASSWORD_MIN_LENGTH, formatAuthError, getPasswordPolicyError } from "@/lib/authErrors";
import { validatePassword } from "@/lib/passwordValidator";

type Mode = "login" | "signup";

const INPUT_CLASS =
  "w-full py-3 px-4 border border-border rounded-lg text-sm bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50";

export default function EmailAuthPage() {
  const { t } = useTranslation();
  const { user, loading, signInWithEmail, signUpWithEmail } = useAuth();
  const router = useRouter();
  const params = useParams();
  const locale = (params.locale as string) || "ja";

  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmationSent, setConfirmationSent] = useState(false);

  const isSignUp = mode === "signup";
  const passwordValidation = useMemo(() => validatePassword(password), [password]);

  useEffect(() => {
    if (!loading && user) {
      router.replace(`/${locale}`);
    }
  }, [user, loading, router, locale]);

  // メールアドレスは残し、パスワードとエラーは消す
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setError(null);
    setPassword("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSignUp) {
      if (!name.trim()) {
        setError(t("auth.errors.nameRequired"));
        return;
      }
      const policyError = getPasswordPolicyError(passwordValidation.checks, t);
      if (policyError) {
        setError(policyError);
        return;
      }
    } else if (password.length < PASSWORD_MIN_LENGTH) {
      setError(t("auth.errors.passwordTooShort", { minLength: PASSWORD_MIN_LENGTH }));
      return;
    }
    try {
      setSubmitting(true);
      setError(null);
      if (isSignUp) {
        const success = await signUpWithEmail(email, password, name.trim());
        if (success) {
          setConfirmationSent(true);
        }
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err: unknown) {
      setError(formatAuthError(err, isSignUp ? "signup" : "signin", t));
    } finally {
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
        <div>
          <button
            type="button"
            onClick={() => router.push(`/${locale}/login`)}
            aria-label={t("common.back")}
            className="-ml-2 p-2 rounded-lg text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="text-center flex flex-col items-center">
          <SwimHubTimerIcon className="w-20 h-20 mx-auto mb-4" />
          <h1 className="text-xl sm:text-2xl font-extrabold text-foreground">
            {t("auth.emailAuth.title")}
          </h1>
        </div>

        {confirmationSent ? (
          <div
            data-testid="signup-confirmation-sent"
            className="p-4 bg-green-50 border border-green-200 text-green-700 rounded-lg"
          >
            <div className="flex items-start">
              <CheckCircle2 className="w-5 h-5 text-green-400 mt-0.5 mr-3 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">{t("auth.confirmEmailSent")}</p>
                <p className="mt-1 text-sm">{t("auth.confirmEmailDesc")}</p>
              </div>
            </div>
            <button
              type="button"
              className="mt-3 text-sm text-primary underline hover:text-primary/80"
              onClick={() => {
                setConfirmationSent(false);
                setMode("login");
                setError(null);
                setPassword("");
              }}
            >
              {t("auth.emailAuth.backToLogin")}
            </button>
          </div>
        ) : (
          <>
            <div role="tablist" className="flex rounded-[10px] bg-primary/10 p-[3px]">
              {(["login", "signup"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => switchMode(m)}
                  className={`flex-1 rounded-lg py-2 text-center text-sm transition ${
                    mode === m
                      ? "bg-card font-bold text-primary"
                      : "font-medium text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m === "login" ? t("auth.emailAuth.tabLogin") : t("auth.emailAuth.tabSignup")}
                </button>
              ))}
            </div>

            {error && <AuthErrorBanner message={error} />}

            <form onSubmit={handleSubmit} className="space-y-3">
              {isSignUp && (
                <input
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("auth.namePlaceholder")}
                  required
                  disabled={submitting}
                  className={INPUT_CLASS}
                />
              )}
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("auth.emailPlaceholder")}
                required
                disabled={submitting}
                className={INPUT_CLASS}
              />
              <input
                type="password"
                autoComplete={isSignUp ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("auth.passwordPlaceholder")}
                required
                disabled={submitting}
                className={INPUT_CLASS}
              />
              {isSignUp && <PasswordRequirementsList checks={passwordValidation.checks} t={t} />}
              {!isSignUp && (
                <div className="text-right">
                  <Link
                    href={`/${locale}/reset-password${email ? `?email=${encodeURIComponent(email)}` : ""}`}
                    className="text-xs text-primary underline hover:text-primary/80"
                  >
                    {t("auth.forgotPasswordLink")}
                  </Link>
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-lg text-sm font-medium text-white bg-primary hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
              >
                {isSignUp ? t("auth.emailAuth.submitSignup") : t("auth.emailAuth.submitLogin")}
              </button>
            </form>

            {isSignUp && <TermsAgreement />}
          </>
        )}
      </div>
    </div>
  );
}

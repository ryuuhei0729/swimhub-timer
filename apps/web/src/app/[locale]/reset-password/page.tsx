"use client";

import { Suspense, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useRouter, useSearchParams, useParams } from "next/navigation";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { SwimHubTimerIcon } from "@/components/icons/SwimHubTimerIcon";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { AuthErrorBanner } from "@/components/auth/AuthErrorBanner";
import { formatAuthError } from "@/lib/authErrors";

function ResetPasswordContent() {
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams();
  const locale = (params.locale as string) || "ja";

  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const supabase = getSupabaseBrowserClient()!;
      // 登録の無いメールでも Supabase は成功を返す。エラーになるのは回数制限・通信・障害だけなので、
      // 送れなかったことを伝えても登録の有無は分からない (swim-hub・scanner の web と同じ扱い)
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/api/auth/callback`,
      });
      if (resetError) throw resetError;
      setSent(true);
    } catch (err) {
      setError(formatAuthError(err, "signin", t));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md w-full space-y-6 bg-card p-6 sm:p-8 md:p-10 rounded-2xl shadow-xl">
        <div>
          <button
            type="button"
            onClick={() => router.back()}
            aria-label={t("common.back")}
            className="-ml-2 p-2 rounded-lg text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="text-center flex flex-col items-center">
          <SwimHubTimerIcon className="w-20 h-20 mx-auto mb-4" />
          <h1 className="text-xl sm:text-2xl font-extrabold text-foreground">
            {t("auth.forgotPassword.title")}
          </h1>
        </div>

        {sent ? (
          <div className="space-y-4">
            <div
              role="status"
              className="p-4 bg-green-50 border border-green-200 text-green-700 rounded-lg text-sm leading-relaxed"
            >
              {t("auth.forgotPassword.successMessage")}
            </div>
            <Link
              href={`/${locale}/login/email`}
              className="block w-full py-3 px-4 rounded-lg text-center text-sm font-medium text-white bg-primary hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition duration-150 ease-in-out"
            >
              {t("auth.backToLogin")}
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("auth.forgotPassword.subtitle")}</p>
            {error && <AuthErrorBanner message={error} />}
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("auth.emailPlaceholder")}
              aria-label={t("auth.email")}
              required
              disabled={submitting}
              className="w-full py-3 px-4 border border-border rounded-lg text-sm bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-lg text-sm font-medium text-white bg-primary hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition duration-150 ease-in-out"
            >
              {t("auth.forgotPassword.submit")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

// useSearchParams はプリレンダー時に Suspense 境界が必須
export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}

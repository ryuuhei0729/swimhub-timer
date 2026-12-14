import type { TFunction } from "i18next";
import type { PasswordChecks } from "@/lib/passwordValidator";

export const PASSWORD_MIN_LENGTH = 6;

// エラーコードを安全なメッセージに変換（swim-hub の errorMap に準拠）
const ERROR_CODE_KEYS: Record<string, string> = {
  guardian_not_allowed: "auth.guardianNotAllowed.description",
  access_denied: "auth.errors.accessDenied",
  invalid_request: "auth.errors.invalidRequest",
  server_error: "auth.errors.serverError",
  temporarily_unavailable: "auth.errors.temporarilyUnavailable",
  invalid_grant: "auth.errors.invalidGrant",
  invalid_client: "auth.errors.invalidClient",
  unauthorized_client: "auth.errors.unauthorizedClient",
  unsupported_response_type: "auth.errors.unsupportedResponseType",
  invalid_scope: "auth.errors.invalidScope",
  session_not_found: "auth.errors.sessionNotFound",
  email_not_confirmed: "auth.errors.emailNotConfirmed",
  invalid_credentials: "auth.errors.invalidCredentials",
  user_not_found: "auth.errors.userNotFound",
  email_already_exists: "auth.errors.alreadyRegistered",
  weak_password: "auth.errors.weakPassword",
  password_too_short: "auth.errors.passwordTooShort",
  password_too_long: "auth.errors.passwordTooLong",
  invalid_email: "auth.errors.invalidEmail",
  invalid_phone: "auth.errors.invalidPhone",
  phone_not_found: "auth.errors.phoneNotFound",
  invalid_otp: "auth.errors.invalidOtp",
  expired_otp: "auth.errors.expiredOtp",
  // Supabase実エラーコード（verifyOtp失敗時）。expired_otp は語順が実コードと逆のため追加
  otp_expired: "auth.errors.expiredOtp",
  otp_disabled: "auth.errors.invalidOtp",
  too_many_requests: "auth.errors.tooManyRequests",
  rate_limit_exceeded: "auth.errors.rateLimitExceeded",
};

export function getErrorFromCode(code: string, t: TFunction): string {
  const key = ERROR_CODE_KEYS[code];
  if (key) {
    return t(key);
  }
  return t("auth.errors.generic");
}

// エラーメッセージ文字列からOWASP準拠のi18nキーを返す（swim-hub の formatAuthError に準拠）
export function formatAuthError(err: unknown, action: "signin" | "signup", t: TFunction): string {
  const errMsg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const msg = errMsg.toLowerCase();

  // ログイン認証エラー（OWASP準拠: アカウント列挙攻撃を防止）
  if (action === "signin") {
    if (
      (msg.includes("invalid") && (msg.includes("credentials") || msg.includes("email"))) ||
      msg.includes("email not confirmed")
    ) {
      return t("auth.errors.invalidCredentials");
    }
    if (msg.includes("too many requests")) {
      return t("auth.errors.tooManyRequests");
    }
  }

  // サインアップエラー（OWASP準拠）
  if (action === "signup") {
    if (msg.includes("already registered") || msg.includes("already exists")) {
      return t("auth.errors.alreadyRegistered");
    }
    if (
      (msg.includes("password") && msg.includes("weak")) ||
      msg.includes("too short") ||
      (msg.includes("at least") && msg.includes("characters")) ||
      (msg.includes("minimum") && msg.includes("characters"))
    ) {
      return t("auth.errors.weakPassword");
    }
  }

  // 共通エラー
  if (msg.includes("captcha")) {
    return t("auth.errors.captchaRequired");
  }
  if (msg.includes("rate limit")) {
    return t("auth.errors.rateLimitExceeded");
  }
  if (msg.includes("network") || msg.includes("connection")) {
    return t("auth.errors.networkError");
  }

  return t("auth.errors.generic");
}

/** 新しいパスワードの条件を満たさないときのメッセージ。満たしていれば null */
export function getPasswordPolicyError(checks: PasswordChecks, t: TFunction): string | null {
  if (!checks.minLength) return t("auth.errors.passwordTooShort", { minLength: PASSWORD_MIN_LENGTH });
  if (!checks.lowercase) return t("auth.errors.passwordMissingLowercase");
  if (!checks.uppercase) return t("auth.errors.passwordMissingUppercase");
  if (!checks.digit) return t("auth.errors.passwordMissingDigit");
  if (!checks.symbol) return t("auth.errors.passwordMissingSymbol");
  return null;
}

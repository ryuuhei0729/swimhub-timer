/**
 * 未ログインのページ (/[locale]/login・/login/email・/reset-password・/update-password) の共通ハーネス。
 * テストファイルではページより前に `import { ... } from "@/__tests__/fixtures/authPageHarness";` する
 * (vitest.config の include は *.test.* / *.spec.* だけなので、テストとしては集めない)。
 *
 * モックするモジュール (テストファイル側で同じモジュールを vi.mock し直さない。挙動を変えたいときはここに設定項目を足す):
 *  - next/navigation          … useRouter は authPage.router。useSearchParams は setSearchParams() の値、
 *                                useParams は { locale }、usePathname は setPathname() の値
 *  - @/lib/supabase/client    … getSupabaseBrowserClient は authPage.supabase (偽物)。
 *                                本物の AuthProvider を通すので、ページと AuthProvider の受け渡しを決め打ちしない。
 *                                rpc("is_guardian_account") は setGuardian() の値で答える (既定は false = 保護者でない)。
 *                                onAuthStateChange の購読者には emitAuthEvent() で通知でき、signOut も本物と同じく
 *                                セッションを消して SIGNED_OUT を通知する
 *
 * 文言は本物の I18nProvider (@swimhub-timer/i18n の5ロケール) を通す。期待値は tr() で同じリソースから引く
 * (手書きの訳は文言の更新に追従できない)。tr() はキーが無ければ投げる
 * (キーが無いと i18next はキー文字列を返すので、画面もキー文字列を出して偽の一致になるのを防ぐ)。
 */
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import i18next from "i18next";
import { expect, vi } from "vitest";
import type { SupportedLocale } from "@swimhub-timer/i18n";

// ---------------------------------------------------------------------------
// next/navigation
// ---------------------------------------------------------------------------
const nav = vi.hoisted(() => ({
  router: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
    forward: vi.fn(),
  },
  search: "",
  locale: "ja",
  pathname: "/ja/login",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => nav.router,
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({ locale: nav.locale }),
  usePathname: () => nav.pathname,
  redirect: vi.fn(),
  notFound: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Supabase (ブラウザのクライアント)
// ---------------------------------------------------------------------------
type FakeSession = { user: { id: string; email: string }; access_token: string } | null;

/** null は「保護者でない」(v2 の裁定)。"error" は判定のエラー */
type GuardianAnswer = boolean | null | "error";

const sb = vi.hoisted(() => {
  const state: { session: unknown; guardian: boolean | null | "error" } = { session: null, guardian: false };
  type Listener = (event: string, session: unknown) => void;
  const listeners = new Set<Listener>();
  const emit = (event: string, session: unknown) => {
    for (const l of [...listeners]) l(event, session);
  };
  const auth = {
    onAuthStateChange: vi.fn((listener: Listener) => {
      listeners.add(listener);
      return { data: { subscription: { unsubscribe: vi.fn(() => listeners.delete(listener)) } } };
    }),
    getSession: vi.fn(async () => ({ data: { session: state.session } })),
    getUser: vi.fn(async () => ({
      data: { user: (state.session as { user?: unknown } | null)?.user ?? null },
      error: null,
    })),
    signInWithOAuth: vi.fn(),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    // 本物と同じく、サインアウトしたらセッションを消して購読者に SIGNED_OUT を通知する
    signOut: vi.fn<(options?: { scope?: string }) => Promise<{ error: null }>>(async () => {
      state.session = null;
      emit("SIGNED_OUT", null);
      return { error: null };
    }),
  };
  // F7-2: 保護者アカウントかの判定 (ユーザー権限で is_guardian_account を呼ぶ)
  const rpc = vi.fn(async (name: string) => {
    if (name !== "is_guardian_account") {
      return { data: null, error: { code: "PGRST202", message: `unexpected rpc ${name}` } };
    }
    if (state.guardian === "error") {
      return { data: null, error: { code: "", message: "TypeError: Failed to fetch" } };
    }
    return { data: state.guardian, error: null };
  });
  // AuthProvider がログイン中にプランを読む (user_subscriptions)。無料プランの行を返す
  const single = vi.fn(async () => ({ data: { plan: "free", status: null }, error: null }));
  const client = {
    auth,
    rpc,
    from: vi.fn(() => ({ select: () => ({ eq: () => ({ single }) }) })),
  };
  return { state, client, emit, listeners };
});

vi.mock("@/lib/supabase/client", () => ({
  supabase: sb.client,
  getSupabaseBrowserClient: () => sb.client,
}));

// ハーネスの mock より後に読み込む
import { I18nProvider } from "@/components/I18nProvider";
import { AuthProvider } from "@/components/auth/AuthProvider";

// ---------------------------------------------------------------------------
// 公開する操作
// ---------------------------------------------------------------------------
export const authPage = {
  router: nav.router,
  supabase: sb.client,
  auth: sb.client.auth,
};

export const SIGNED_IN: FakeSession = {
  user: { id: "user-1", email: "swimmer@example.com" },
  access_token: "token",
};

/** Supabase の AuthError と同じく Error のインスタンスでエラーを返す */
export function authError(message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { status: 400, ...extra });
}

/** 新規登録の成功 (確認メールを送った)。identities が1件ある */
export const SIGN_UP_SENT = {
  data: { user: { id: "new-user", identities: [{ id: "identity-1" }] }, session: null },
  error: null,
};
/** 登録済みのメールで新規登録したとき (Confirm Email 有効時)。error は無く identities が空 */
export const SIGN_UP_ALREADY_REGISTERED = {
  data: { user: { id: "existing-user", identities: [] }, session: null },
  error: null,
};

export function setSession(session: FakeSession): void {
  sb.state.session = session;
}

/** rpc("is_guardian_account") の答え。true なら保護者 */
export function setGuardian(answer: GuardianAnswer): void {
  sb.state.guardian = answer;
}

/** onAuthStateChange の購読者に通知する (ログイン・トークン更新など)。session も差し替える */
export function emitAuthEvent(event: string, session: FakeSession): void {
  sb.state.session = session;
  sb.emit(event, session);
}

export function setSearchParams(search: string): void {
  nav.search = search;
}

export function setPathname(pathname: string): void {
  nav.pathname = pathname;
}

/** 各テストの前に呼ぶ。未ログイン・ja・クエリ無し・Supabase は成功を返す、に戻す */
export function resetAuthPageHarness(): void {
  vi.clearAllMocks();
  nav.search = "";
  nav.locale = "ja";
  nav.pathname = "/ja/login";
  sb.state.session = null;
  sb.state.guardian = false;
  sb.client.auth.signInWithOAuth.mockReset().mockResolvedValue({ data: {}, error: null });
  sb.client.auth.signInWithPassword
    .mockReset()
    .mockResolvedValue({ data: { user: SIGNED_IN!.user, session: SIGNED_IN }, error: null });
  sb.client.auth.signUp.mockReset().mockResolvedValue(SIGN_UP_SENT);
  sb.client.auth.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
  sb.client.auth.updateUser.mockReset().mockResolvedValue({ data: { user: SIGNED_IN!.user }, error: null });
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

/** 本物の I18nProvider と AuthProvider で包んで描画し、AuthProvider の読み込み (getSession) が終わるのを待つ */
export async function renderAuthPage(ui: React.ReactElement, { locale = "ja" }: { locale?: SupportedLocale } = {}) {
  nav.locale = locale;
  const result = render(
    <I18nProvider locale={locale}>
      <AuthProvider>{ui}</AuthProvider>
    </I18nProvider>,
  );
  await waitFor(() => expect(sb.client.auth.getSession).toHaveBeenCalled());
  return result;
}

/** 本物の翻訳リソースから文言を引く。キーが無ければ投げる */
export function tr(key: string, opts?: Record<string, unknown>, locale: SupportedLocale = "ja"): string {
  // getResource は fallbackLng (ja) を見ないので、en などに訳が無いことも拾える
  if (typeof i18next.getResource(locale, "translation", key) !== "string") {
    throw new Error(`翻訳キー ${key} が ${locale} に無い`);
  }
  return i18next.getFixedT(locale)(key, opts) as string;
}

/**
 * el (ボタンかリンク) を押したときの行き先を返す。
 * リンク (<a href>) なら href、ボタンならクリックして router.push に渡された先。
 * replace で移ったものは「戻れない」ので null を返す (ブラウザの戻るで戻れることが仕様)。
 */
export function navigationTarget(el: HTMLElement): string | null {
  const anchor = el.closest("a");
  if (anchor) return anchor.getAttribute("href");
  const before = nav.router.push.mock.calls.length;
  el.click();
  const call = nav.router.push.mock.calls[before];
  return call ? String(call[0]) : null;
}

/**
 * ボタンかリンクを、読み上げ名が name で始まるもので1つ取る
 * (「直近で利用」を読み上げ名に足す実装もあるので前方一致。0個・2個以上なら投げる)
 */
export function control(name: string): HTMLElement {
  const match = (accessibleName: string) => accessibleName.startsWith(name);
  const found = [
    ...screen.queryAllByRole("button", { name: match }),
    ...screen.queryAllByRole("link", { name: match }),
  ];
  if (found.length !== 1) {
    throw new Error(`「${name}」で始まるボタン・リンクが ${found.length} 個ある (1個のはず)`);
  }
  return found[0]!;
}

/** 読み上げ名と説明 (aria-describedby) を合わせた文字列。「直近で利用」をどちらで読ませても拾う */
export function spokenText(el: HTMLElement): string {
  const describedBy = (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
  return `${el.getAttribute("aria-label") ?? el.textContent ?? ""} ${describedBy}`;
}

/** 押せない状態か (disabled か aria-disabled="true") */
export function isInert(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
}

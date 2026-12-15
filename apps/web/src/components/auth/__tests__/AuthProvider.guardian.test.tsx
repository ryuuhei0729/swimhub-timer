/**
 * Sprint Contract (2026-12-11 セキュリティ修正) F7-2 — web の timer に保護者アカウントで入れない。
 *
 * PM の裁定「F7 web の締め出し場所」:
 *   クライアントの AuthProvider で user が決まったら判定 → 保護者なら signOut (local) →
 *   /{locale}/login?error=guardian_not_allowed。callback では何もしない。
 *   AuthProvider は初期セッションと変化 (ログイン) の両方を拾う。
 * 「F7 のサインアウト」: 常に scope: "local" (保護者アカウントは共有。global だと他の保護者も締め出す)。
 *
 * v2 の追加裁定: 判定は rpc("is_guardian_account")。戻り値の null・false は「保護者でない」。
 *   クライアントの判定がエラーのときは締め出さない (API が 403 で止める)。
 * 本物の I18nProvider・AuthProvider を通し、Supabase のクライアントだけを偽物にする (authPageHarness)。
 * 送り先は router.replace / router.push のどちらでもよい (どちらかに渡った URL を見る)。
 */
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGNED_IN,
  authPage,
  emitAuthEvent,
  renderAuthPage,
  resetAuthPageHarness,
  setGuardian,
  setSession,
} from "@/__tests__/fixtures/authPageHarness";

const LOCKOUT_PATH = (locale: string) => `/${locale}/login?error=guardian_not_allowed`;

function navigatedTo(): string[] {
  return [...authPage.router.replace.mock.calls, ...authPage.router.push.mock.calls].map((c) => String(c[0]));
}

function signOutArgs(): unknown[] {
  return authPage.auth.signOut.mock.calls.map((c) => c[0]);
}

function guardianRpcCalls(): number {
  return authPage.supabase.rpc.mock.calls.filter((c) => c[0] === "is_guardian_account").length;
}

function Home() {
  return <p>home</p>;
}

beforeEach(() => {
  resetAuthPageHarness();
});

describe("F7-2 既存のセッションのまま開いた保護者", () => {
  it("ja: signOut (local) され、/ja/login?error=guardian_not_allowed に送られる", async () => {
    setSession(SIGNED_IN);
    setGuardian(true);
    await renderAuthPage(<Home />, { locale: "ja" });

    await waitFor(() => expect(navigatedTo()).toContain(LOCKOUT_PATH("ja")));
    expect(signOutArgs().length).toBeGreaterThanOrEqual(1);
    for (const arg of signOutArgs()) expect(arg).toEqual({ scope: "local" });
  });

  it("en: 送り先のロケールは開いていた画面のロケール (/en/login?error=guardian_not_allowed)", async () => {
    setSession(SIGNED_IN);
    setGuardian(true);
    await renderAuthPage(<Home />, { locale: "en" });

    await waitFor(() => expect(navigatedTo()).toContain(LOCKOUT_PATH("en")));
    expect(navigatedTo()).not.toContain(LOCKOUT_PATH("ja"));
  });

  it("サインアウトしてからログイン画面に送る (送った時点でセッションが残っていない)", async () => {
    setSession(SIGNED_IN);
    setGuardian(true);
    let signedOutBeforeNavigation: boolean | null = null;
    authPage.router.replace.mockImplementation(() => {
      signedOutBeforeNavigation ??= authPage.auth.signOut.mock.calls.length > 0;
    });
    authPage.router.push.mockImplementation(() => {
      signedOutBeforeNavigation ??= authPage.auth.signOut.mock.calls.length > 0;
    });
    await renderAuthPage(<Home />, { locale: "ja" });

    await waitFor(() => expect(navigatedTo()).toContain(LOCKOUT_PATH("ja")));
    expect(signedOutBeforeNavigation).toBe(true);
  });
});

describe("F7-2 ログイン (セッションの変化) で保護者になった", () => {
  it("未ログインで開いた後に保護者でログインすると、signOut (local) されて締め出される", async () => {
    setGuardian(true);
    await renderAuthPage(<Home />, { locale: "ja" });
    expect(authPage.auth.signOut).not.toHaveBeenCalled();

    emitAuthEvent("SIGNED_IN", SIGNED_IN);

    await waitFor(() => expect(navigatedTo()).toContain(LOCKOUT_PATH("ja")));
    for (const arg of signOutArgs()) expect(arg).toEqual({ scope: "local" });
    expect(signOutArgs().length).toBeGreaterThanOrEqual(1);
  });
});

describe("F7-2 保護者でないユーザーは不変", () => {
  it.each([false, null])("判定が %s なら、判定はするがサインアウトもログイン画面への送り出しもしない", async (answer) => {
    setSession(SIGNED_IN);
    setGuardian(answer);
    await renderAuthPage(<Home />, { locale: "ja" });

    await waitFor(() => expect(guardianRpcCalls()).toBeGreaterThanOrEqual(1));
    // 判定の後の処理が落ち着くのを待つ
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(authPage.auth.signOut).not.toHaveBeenCalled();
    expect(navigatedTo().filter((p) => p.includes("guardian_not_allowed"))).toEqual([]);
  });

  it("判定がエラーのときは締め出さない (v2 の裁定。API が 403 で止める)", async () => {
    setSession(SIGNED_IN);
    setGuardian("error");
    await renderAuthPage(<Home />, { locale: "ja" });

    await waitFor(() => expect(guardianRpcCalls()).toBeGreaterThanOrEqual(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(authPage.auth.signOut).not.toHaveBeenCalled();
    expect(navigatedTo().filter((p) => p.includes("guardian_not_allowed"))).toEqual([]);
  });

  it("未ログインでは、サインアウトもログイン画面への送り出しもしない", async () => {
    setGuardian(true);
    await renderAuthPage(<Home />, { locale: "ja" });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(authPage.auth.signOut).not.toHaveBeenCalled();
    expect(navigatedTo()).toEqual([]);
  });
});

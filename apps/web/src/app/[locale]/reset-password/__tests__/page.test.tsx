/**
 * パスワード再設定メールの送信 /[locale]/reset-password (新設・noindex) — ログインと新規登録の入口を1画面にまとめる
 * Sprint Contract (swim-hub/docs/specs/auth-entry.md) 2-3 の T web。
 *   - メールアドレスを入れて再設定メールを送る。メール画面の「パスワードをお忘れですか？」から来て、入力済みのメールを引き継ぐ
 *     (?email= で渡す。メール画面側は login/email/__tests__/page.test.tsx)
 *   - 送った後は、登録の有無にかかわらず同じ「メールを送りました」を出す
 *   - メールのリンクは /api/auth/callback を通る (type=recovery → /[locale]/update-password。route.test.ts)
 *   - noindex
 *   成功条件 16: メール画面から再設定メールを送れる
 *
 * 文言は mobile と同じ意味のキーを使い回す (契約 4 章): 送る画面は auth.forgotPassword.*。
 * 本物の I18nProvider・AuthProvider を通し、Supabase のクライアントだけを偽物にする (authPageHarness)。
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  authPage,
  renderAuthPage,
  resetAuthPageHarness,
  setSearchParams,
  tr,
} from "@/__tests__/fixtures/authPageHarness";
import { resolveRobots } from "@/__tests__/fixtures/pageMetadata";
import ResetPasswordPage from "../page";

beforeEach(() => {
  resetAuthPageHarness();
});

async function renderPage() {
  const result = await renderAuthPage(<ResetPasswordPage />);
  await screen.findByRole("heading", { name: tr("auth.forgotPassword.title") });
  return result;
}

const emailInput = () => document.querySelector<HTMLInputElement>('input[type="email"]');
const submit = () => screen.getByRole("button", { name: tr("auth.forgotPassword.submit") });

function send(email: string) {
  const el = emailInput();
  if (!el) throw new Error("メールの入力欄が無い");
  fireEvent.change(el, { target: { value: email } });
  fireEvent.click(submit());
}

describe("再設定メールを送る", () => {
  it("見出しは auth.forgotPassword.title。メールの入力欄と送信ボタンがある", async () => {
    await renderPage();
    expect(emailInput()).not.toBeNull();
    expect(submit()).toBeInTheDocument();
  });

  it("メール画面から ?email= で来たら、入力欄に入っている", async () => {
    setSearchParams(`email=${encodeURIComponent("a+b@example.com")}`);
    await renderPage();
    expect(emailInput()!.value).toBe("a+b@example.com");
  });

  it("?email= が無ければ空", async () => {
    await renderPage();
    expect(emailInput()!.value).toBe("");
  });

  it("送ると resetPasswordForEmail に、メールと /api/auth/callback (クエリ無し) を渡す", async () => {
    await renderPage();
    send("swimmer@example.com");
    await waitFor(() =>
      expect(authPage.auth.resetPasswordForEmail).toHaveBeenCalledWith("swimmer@example.com", {
        redirectTo: `${window.location.origin}/api/auth/callback`,
      }),
    );
    expect(await screen.findByText(tr("auth.forgotPassword.successMessage"))).toBeInTheDocument();
  });

  // 登録の無いメールでも Supabase は成功を返す (エラーになるのは回数制限・通信・障害だけ) ので、
  // 送れなかったことを伝えても登録の有無は分からない。swim-hub・scanner の web と同じく、送れたことにしない
  it("Supabase が回数制限のエラーを返したら、送れたことにせずエラーを出し、もう一度押せる", async () => {
    authPage.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: null,
      error: Object.assign(new Error("Too many requests"), { status: 429 }),
    });
    await renderPage();
    send("swimmer@example.com");
    expect((await screen.findByRole("alert")).textContent).toBe(tr("auth.errors.tooManyRequests"));
    expect(screen.queryByText(tr("auth.forgotPassword.successMessage"))).toBeNull();
    expect(submit()).not.toBeDisabled();

    send("swimmer@example.com");
    expect(await screen.findByText(tr("auth.forgotPassword.successMessage"))).toBeInTheDocument();
    expect(authPage.auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
  });

  it("通信が例外で失敗したら、送れたことにせずエラーを出し、もう一度押せる", async () => {
    authPage.auth.resetPasswordForEmail.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await renderPage();
    send("swimmer@example.com");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(tr("auth.forgotPassword.successMessage"))).toBeNull();
    expect(submit()).not.toBeDisabled();
  });

  it("空入力: 送らない", async () => {
    await renderPage();
    fireEvent.click(submit());
    await Promise.resolve();
    expect(authPage.auth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(screen.queryByText(tr("auth.forgotPassword.successMessage"))).toBeNull();
  });

  it("形式違いのメール (abc): 送らない", async () => {
    await renderPage();
    send("abc");
    await Promise.resolve();
    expect(authPage.auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });
});

describe("noindex", () => {
  it("/[locale]/reset-password の metadata は robots.index=false", async () => {
    const robots = await resolveRobots(
      () => import("../layout"),
      () => import("../page"),
    );
    expect(robots).toMatchObject({ index: false });
  });
});

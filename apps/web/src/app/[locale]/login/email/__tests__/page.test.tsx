/**
 * メール画面 /[locale]/login/email (新設・noindex) — ログインと新規登録の入口を1画面にまとめる Sprint Contract
 * (swim-hub/docs/specs/auth-entry.md) の T web。今の login ページの中のメール入力と切り替えを引き継ぐ。
 *   2-2 / 成功条件 4 : 見出し auth.emailAuth.title。「ログイン | 新規登録」のタブ (role="tablist"・role="tab"・aria-selected)。
 *                      最初はログイン
 *   成功条件 5 : 切り替えるとメールアドレスは残り、パスワードとエラーは消える
 *   成功条件 6 : ログイン側。正しい組でログインできる。空入力・形式違い・短いパスワード・誤った組・通信エラーで
 *                今と同じメッセージが出て、もう一度押せる。「パスワードをお忘れですか？」で再設定へ (入力済みのメールを引き継ぐ)
 *   成功条件 7 : 新規登録側。名前・メール・パスワード (条件の一覧つき)。検証は今と同じ。送ると確認メールの案内が出て、
 *                「ログインに戻る」でログイン側がメールアドレス入力済みで開く
 *   成功条件 8 : 登録済みのメール (Supabase の応答の identities が空) で新規登録すると「既に登録されています」
 *   成功条件 9 : 新規登録側に同意文
 *   成功条件 13: 戻るで入口 (/[locale]/login) へ。ログイン済みならホームへ
 *   2-3        : noindex
 *
 * 本物の I18nProvider・AuthProvider を通し、Supabase のクライアントだけを偽物にする (authPageHarness)。
 * 入力欄は type (email・password) と autocomplete="name" で取る (今の login ページと同じ属性)。
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGNED_IN,
  SIGN_UP_ALREADY_REGISTERED,
  SIGN_UP_SENT,
  authError,
  authPage,
  control,
  navigationTarget,
  renderAuthPage,
  resetAuthPageHarness,
  setSearchParams,
  setSession,
  tr,
} from "@/__tests__/fixtures/authPageHarness";
import { setLastLoginMethod } from "@/lib/lastLoginMethod";
import EmailAuthPage from "../page";

const EMAIL = "swimmer@example.com";
const VALID_PASSWORD = "Abc12!"; // 6文字・小文字・大文字・数字・記号 (境界: ちょうど6文字)
const NAME = "山田太郎";

beforeEach(() => {
  resetAuthPageHarness();
});

async function renderEmailPage(locale: "ja" | "en" = "ja") {
  const result = await renderAuthPage(<EmailAuthPage />, { locale });
  await screen.findByRole("heading", { name: tr("auth.emailAuth.title", undefined, locale) });
  return result;
}

function input(selector: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(selector);
}
const emailInput = () => input('input[type="email"]');
const passwordInput = () => input('input[type="password"]');
const nameInput = () => input('input[autocomplete="name"]');

function type(el: HTMLInputElement | null, value: string) {
  if (!el) throw new Error("入力欄が無い");
  fireEvent.change(el, { target: { value } });
}

const loginTab = () => screen.getByRole("tab", { name: tr("auth.emailAuth.tabLogin") });
const signupTab = () => screen.getByRole("tab", { name: tr("auth.emailAuth.tabSignup") });
const loginSubmit = () => screen.getByRole("button", { name: tr("auth.emailAuth.submitLogin") });
const signupSubmit = () => screen.getByRole("button", { name: tr("auth.emailAuth.submitSignup") });

function fillSignup({ name = NAME, email = EMAIL, password = VALID_PASSWORD } = {}) {
  type(nameInput(), name);
  type(emailInput(), email);
  type(passwordInput(), password);
}

describe("2-2・成功条件 4: 見出しとタブ。最初はログイン", () => {
  it("見出しは auth.emailAuth.title", async () => {
    await renderEmailPage();
    expect(screen.getByRole("heading", { name: tr("auth.emailAuth.title") })).toBeInTheDocument();
  });

  it("tablist の中にタブが2つ (ログイン・新規登録)。最初はログインが aria-selected=true", async () => {
    await renderEmailPage();
    const tablist = screen.getByRole("tablist");
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs.every((t) => tablist.contains(t))).toBe(true);
    expect(loginTab()).toHaveAttribute("aria-selected", "true");
    expect(signupTab()).toHaveAttribute("aria-selected", "false");
  });

  it("ログイン側: メール・パスワード・送信「ログイン」・「パスワードをお忘れですか？」。名前と条件の一覧は無い", async () => {
    await renderEmailPage();
    expect(emailInput()).not.toBeNull();
    expect(passwordInput()).not.toBeNull();
    expect(passwordInput()).toHaveAttribute("autocomplete", "current-password");
    expect(loginSubmit()).toBeInTheDocument();
    expect(control(tr("auth.forgotPasswordLink"))).toBeInTheDocument();
    expect(nameInput()).toBeNull();
    expect(screen.queryByText(tr("auth.passwordRequirements.title"))).toBeNull();
  });

  it("新規登録タブで新規登録側: 名前・メール・パスワード (new-password)・条件の一覧・送信「アカウントを作成」", async () => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    expect(signupTab()).toHaveAttribute("aria-selected", "true");
    expect(loginTab()).toHaveAttribute("aria-selected", "false");
    expect(nameInput()).not.toBeNull();
    expect(emailInput()).not.toBeNull();
    expect(passwordInput()).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText(tr("auth.passwordRequirements.title"))).toBeInTheDocument();
    for (const item of ["minLength", "lowercase", "uppercase", "digit", "symbol"]) {
      expect(screen.getByText(tr(`auth.passwordRequirements.${item}`))).toBeInTheDocument();
    }
    expect(signupSubmit()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: tr("auth.emailAuth.submitLogin") })).toBeNull();
  });

  it("境界: ?mode=signup が付いていても最初はログイン (?mode=signup で新規登録側を開くのは S web だけ)", async () => {
    setSearchParams("mode=signup");
    await renderEmailPage();
    expect(loginTab()).toHaveAttribute("aria-selected", "true");
  });
});

describe("成功条件 5: 切り替えるとメールアドレスは残り、パスワードとエラーは消える", () => {
  it("ログイン → 新規登録 → ログイン", async () => {
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), "abcde"); // 5文字 → エラー
    fireEvent.click(loginSubmit());
    const error = tr("auth.errors.passwordTooShort", { minLength: 6 });
    expect(await screen.findByText(error)).toBeInTheDocument();

    fireEvent.click(signupTab());
    expect(emailInput()!.value).toBe(EMAIL);
    expect(passwordInput()!.value).toBe("");
    expect(screen.queryByText(error)).toBeNull();

    type(passwordInput(), VALID_PASSWORD);
    fireEvent.click(loginTab());
    expect(emailInput()!.value).toBe(EMAIL);
    expect(passwordInput()!.value).toBe("");
  });

  it("サーバーのエラー (誤った組) も切り替えで消える", async () => {
    authPage.auth.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: authError("Invalid login credentials"),
    });
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), "Wrong1!");
    fireEvent.click(loginSubmit());
    expect(await screen.findByText(tr("auth.errors.invalidCredentials"))).toBeInTheDocument();

    fireEvent.click(signupTab());
    expect(screen.queryByText(tr("auth.errors.invalidCredentials"))).toBeNull();
    expect(emailInput()!.value).toBe(EMAIL);
  });
});

describe("成功条件 6: ログイン側 (項目と検証は今のログインと同じ)", () => {
  it("正しい組で送ると signInWithPassword に入力どおりのメールとパスワードを渡す", async () => {
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), VALID_PASSWORD);
    fireEvent.click(loginSubmit());
    await waitFor(() =>
      expect(authPage.auth.signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: VALID_PASSWORD }),
    );
  });

  it("空入力: 送らない", async () => {
    await renderEmailPage();
    fireEvent.click(loginSubmit());
    await Promise.resolve();
    expect(authPage.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("形式違いのメール (abc): 送らない", async () => {
    await renderEmailPage();
    type(emailInput(), "abc");
    type(passwordInput(), VALID_PASSWORD);
    fireEvent.click(loginSubmit());
    await Promise.resolve();
    expect(authPage.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("境界: パスワードが5文字なら passwordTooShort (6) を出し、送らない", async () => {
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), "abcde");
    fireEvent.click(loginSubmit());
    expect(await screen.findByText(tr("auth.errors.passwordTooShort", { minLength: 6 }))).toBeInTheDocument();
    expect(authPage.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("境界: パスワードがちょうど6文字なら送る (ログイン側では大文字・記号などの条件は見ない)", async () => {
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), "abcdef");
    fireEvent.click(loginSubmit());
    await waitFor(() => expect(authPage.auth.signInWithPassword).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["誤った組", "Invalid login credentials", "auth.errors.invalidCredentials"],
    ["未確認のメール (今と同じく誤った組と同じ表示)", "Email not confirmed", "auth.errors.invalidCredentials"],
    ["通信エラー", "network error", "auth.errors.networkError"],
    ["回数制限", "Too many requests", "auth.errors.tooManyRequests"],
  ])("%s: エラーを出し、もう一度押せる", async (_label, message, key) => {
    authPage.auth.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: authError(message),
    });
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), VALID_PASSWORD);
    fireEvent.click(loginSubmit());
    expect(await screen.findByText(tr(key))).toBeInTheDocument();

    expect(loginSubmit()).not.toBeDisabled();
    fireEvent.click(loginSubmit());
    await waitFor(() => expect(authPage.auth.signInWithPassword).toHaveBeenCalledTimes(2));
  });

  it("「パスワードをお忘れですか？」で /ja/reset-password へ。入力済みのメールを email クエリで引き継ぐ", async () => {
    await renderEmailPage();
    type(emailInput(), "a+b@example.com");
    const target = navigationTarget(control(tr("auth.forgotPasswordLink")));
    expect(target).not.toBeNull();
    const url = new URL(target!, "http://localhost");
    expect(url.pathname).toBe("/ja/reset-password");
    expect(url.searchParams.get("email")).toBe("a+b@example.com");
  });
});

describe("成功条件 7: 新規登録側 (項目と検証は今の新規登録と同じ)", () => {
  it("正しい入力で送ると signUp に名前 (前後の空白を除く)・メール・パスワードを渡し、確認メールの案内を出す", async () => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup({ name: `  ${NAME}  ` });
    fireEvent.click(signupSubmit());

    expect(await screen.findByTestId("signup-confirmation-sent")).toBeInTheDocument();
    const arg = authPage.auth.signUp.mock.calls[0]![0] as {
      email: string;
      password: string;
      options: { data: { name: string }; emailRedirectTo: string };
    };
    expect(arg.email).toBe(EMAIL);
    expect(arg.password).toBe(VALID_PASSWORD);
    expect(arg.options.data).toEqual({ name: NAME });
    expect(arg.options.emailRedirectTo).toBe(`${window.location.origin}/api/auth/callback`);
  });

  it.each([
    ["名前が空白だけ", { name: "   " }, "auth.errors.nameRequired", undefined],
    ["境界: パスワードが5文字", { password: "Ab1!c" }, "auth.errors.passwordTooShort", { minLength: 6 }],
    ["小文字が無い", { password: "ABC12!" }, "auth.errors.passwordMissingLowercase", undefined],
    ["大文字が無い", { password: "abc12!" }, "auth.errors.passwordMissingUppercase", undefined],
    ["数字が無い", { password: "Abcde!" }, "auth.errors.passwordMissingDigit", undefined],
    ["記号が無い", { password: "Abc123" }, "auth.errors.passwordMissingSymbol", undefined],
  ] as const)("%s: エラー %s を出し、送らない", async (_label, values, key, opts) => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup(values);
    fireEvent.click(signupSubmit());
    expect(await screen.findByText(tr(key, opts))).toBeInTheDocument();
    expect(authPage.auth.signUp).not.toHaveBeenCalled();
  });

  it("空入力: 送らない", async () => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    fireEvent.click(signupSubmit());
    await Promise.resolve();
    expect(authPage.auth.signUp).not.toHaveBeenCalled();
  });

  it("「ログインに戻る」でログイン側がメールアドレス入力済みで開く (パスワードは空)", async () => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup();
    fireEvent.click(signupSubmit());
    expect(await screen.findByTestId("signup-confirmation-sent")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: tr("auth.emailAuth.backToLogin") }));

    expect(loginTab()).toHaveAttribute("aria-selected", "true");
    expect(loginSubmit()).toBeInTheDocument();
    expect(emailInput()!.value).toBe(EMAIL);
    expect(passwordInput()!.value).toBe("");
    expect(screen.queryByTestId("signup-confirmation-sent")).toBeNull();
    // 同じ画面の中で切り替える (今の「ログイン画面に戻る」はメールを消していた)
    expect(authPage.router.push).not.toHaveBeenCalled();
    expect(authPage.router.replace).not.toHaveBeenCalled();
  });

  it("サーバーのエラー (弱いパスワード) を出し、確認メールの案内は出さず、もう一度押せる", async () => {
    authPage.auth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: authError("Password should be at least 6 characters"),
    });
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup();
    fireEvent.click(signupSubmit());
    expect(await screen.findByText(tr("auth.errors.weakPassword"))).toBeInTheDocument();
    expect(screen.queryByTestId("signup-confirmation-sent")).toBeNull();
    fireEvent.click(signupSubmit());
    await waitFor(() => expect(authPage.auth.signUp).toHaveBeenCalledTimes(2));
  });
});

describe("成功条件 8: 登録済みのメールで新規登録すると「既に登録されています」", () => {
  it("signUp が error 無し・identities 空の user を返したら auth.errors.alreadyRegistered を出し、確認メールの案内は出さない", async () => {
    authPage.auth.signUp.mockResolvedValue(SIGN_UP_ALREADY_REGISTERED);
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup();
    fireEvent.click(signupSubmit());

    expect(await screen.findByText(tr("auth.errors.alreadyRegistered"))).toBeInTheDocument();
    expect(screen.queryByTestId("signup-confirmation-sent")).toBeNull();
  });

  it("その文言は「このメールアドレスは既に登録されています」で始まる (ja)", () => {
    expect(tr("auth.errors.alreadyRegistered")).toMatch(/^このメールアドレスは既に登録されています/);
  });

  it("signUp が「User already registered」のエラーを返したときも同じ文言", async () => {
    authPage.auth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: authError("User already registered"),
    });
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup();
    fireEvent.click(signupSubmit());
    expect(await screen.findByText(tr("auth.errors.alreadyRegistered"))).toBeInTheDocument();
  });

  it("対照: identities が1件あれば「既に登録されています」は出ず、確認メールの案内が出る", async () => {
    authPage.auth.signUp.mockResolvedValue(SIGN_UP_SENT);
    await renderEmailPage();
    fireEvent.click(signupTab());
    fillSignup();
    fireEvent.click(signupSubmit());
    expect(await screen.findByTestId("signup-confirmation-sent")).toBeInTheDocument();
    expect(screen.queryByText(tr("auth.errors.alreadyRegistered"))).toBeNull();
  });
});

describe("成功条件 9: 新規登録側に同意文がある", () => {
  it("新規登録側に「利用規約」(/ja/terms)・「プライバシーポリシー」(/ja/privacy) のリンク", async () => {
    await renderEmailPage();
    fireEvent.click(signupTab());
    expect(screen.getByRole("link", { name: tr("auth.terms") })).toHaveAttribute("href", "/ja/terms");
    expect(screen.getByRole("link", { name: tr("privacy.title") })).toHaveAttribute("href", "/ja/privacy");
  });
});

describe("成功条件 10: 「直近で利用」は入口にだけ置く", () => {
  it("前回がメールでも、メール画面には出さない", async () => {
    setLastLoginMethod("email");
    await renderEmailPage();
    await Promise.resolve();
    expect(screen.queryByText(tr("auth.loginMethod.lastUsed"))).toBeNull();
    fireEvent.click(signupTab());
    expect(screen.queryByText(tr("auth.loginMethod.lastUsed"))).toBeNull();
  });

  it("メールでログインに成功したら「直近で利用」をメールで記録する (入口で出すため)", async () => {
    await renderEmailPage();
    type(emailInput(), EMAIL);
    type(passwordInput(), VALID_PASSWORD);
    fireEvent.click(loginSubmit());
    await waitFor(() => expect(document.cookie).toContain("swimhub_last_login_method=email"));
  });
});

describe("成功条件 13: 入口へ戻れる・ログイン済みならホームへ", () => {
  it("戻る (common.back) で入口 /ja/login へ", async () => {
    await renderEmailPage();
    const back = control(tr("common.back"));
    const anchorOrPush = navigationTarget(back);
    const wentBack = authPage.router.back.mock.calls.length === 1;
    expect(anchorOrPush === "/ja/login" || wentBack).toBe(true);
    expect(authPage.router.replace).not.toHaveBeenCalled();
  });

  it("ログイン済みでメール画面を開くと /ja へ replace する", async () => {
    setSession(SIGNED_IN);
    await renderAuthPage(<EmailAuthPage />);
    await waitFor(() => expect(authPage.router.replace).toHaveBeenCalledWith("/ja"));
  });
});

describe("2-3: noindex", () => {
  it("/[locale]/login/email の metadata は robots.index=false", async () => {
    const { resolveRobots } = await import("@/__tests__/fixtures/pageMetadata");
    const robots = await resolveRobots(
      () => import("../layout"),
      () => import("../page"),
    );
    expect(robots).toMatchObject({ index: false });
  });
});

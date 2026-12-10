/**
 * メール画面 (app/(auth)/email.tsx、新設) — ログインと新規登録の入口を1画面にまとめる Sprint Contract
 * (swim-hub/docs/specs/auth-entry.md) の T mobile。消す email-login.tsx・email-signup.tsx の役目を引き継ぐ。
 *   2-2 / 成功条件 4 : タイトル auth.emailAuth.title。上部に「ログイン | 新規登録」のタブ (accessibilityRole="tab"・
 *                      accessibilityState.selected)。最初はログイン
 *   成功条件 5 : 切り替えるとメールアドレスは残り、パスワードとエラーは消える
 *   成功条件 6 : ログイン側。正しい組でログインできる。空入力・短いパスワード・誤った組・通信エラーで今と同じメッセージが出て、
 *                もう一度押せる。「パスワードをお忘れですか？」で forgot-password へ
 *   成功条件 7 : 新規登録側。名前・メール・パスワード (条件の一覧つき)。検証は今と同じ。送ると確認メールの案内が出て、
 *                「ログインに戻る」(auth.emailAuth.backToLogin) でログイン側がメールアドレス入力済みで開く
 *   成功条件 8 : 登録済みのメールで新規登録すると「既に登録されています」(auth.errors.alreadyRegistered) が出る。
 *                確認メールの案内は出ない (文言そのものの修正は require-login-i18n.test.ts)
 *   成功条件 9 : 新規登録側に同意文がある
 *   成功条件 10: 「直近で利用」は入口にだけ置く (メール画面には出さない)
 *   成功条件 12: 戻るボタン (email-auth-back-button) で入口へ戻れる
 *
 * useEmailAuth は本物を通し、supabase の auth だけを authScreenHarness でモックする
 * (画面とフックの間の受け渡しを決め打ちしないため)。文言はキーで探す。
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import {
  SIGN_UP_ALREADY_REGISTERED,
  SIGN_UP_SENT,
  TERMS_AGREE_TEXT,
  authHarness,
  navigatedTo,
  resetAuthHarness,
  setCanGoBack,
} from "./authScreenHarness";
import EmailAuthScreen from "../app/(auth)/email";
import { saveLastLoginMethod } from "../lib/lastLoginMethod";

const ID = {
  back: "email-auth-back-button",
  tabLogin: "email-auth-tab-login",
  tabSignup: "email-auth-tab-signup",
  name: "signup-name-input",
  email: "login-email-input",
  password: "login-password-input",
  loginSubmit: "login-submit-button",
  signupSubmit: "signup-submit-button",
  forgot: "login-forgot-password-link",
  confirmation: "signup-confirmation-sent",
  backToLogin: "signup-back-to-login-button",
} as const;

const KEY = {
  title: "auth.emailAuth.title",
  tabLogin: "auth.emailAuth.tabLogin",
  tabSignup: "auth.emailAuth.tabSignup",
  submitLogin: "auth.emailAuth.submitLogin",
  submitSignup: "auth.emailAuth.submitSignup",
  backToLogin: "auth.emailAuth.backToLogin",
  requirementsTitle: "auth.passwordRequirements.title",
} as const;

const EMAIL = "swimmer@example.com";
const VALID_PASSWORD = "Abc12!"; // 6文字・小文字・大文字・数字・記号 (境界: ちょうど6文字)
const NAME = "山田太郎";

beforeEach(() => {
  resetAuthHarness();
});

function valueOf(testID: string): unknown {
  return screen.getByTestId(testID).props.value;
}

async function type(testID: string, text: string) {
  await fireEvent.changeText(screen.getByTestId(testID), text);
}

async function openSignup() {
  await fireEvent.press(screen.getByTestId(ID.tabSignup));
}

async function fillSignup({
  name = NAME,
  email = EMAIL,
  password = VALID_PASSWORD,
}: { name?: string; email?: string; password?: string } = {}) {
  await type(ID.name, name);
  await type(ID.email, email);
  await type(ID.password, password);
}

describe("2-2・成功条件 4: タイトルと「ログイン | 新規登録」のタブ。最初はログイン", () => {
  it("タイトルは auth.emailAuth.title", async () => {
    await render(<EmailAuthScreen />);
    expect(screen.getByText(KEY.title)).toBeTruthy();
  });

  it("タブは2つ (ログイン・新規登録) で、読み上げはタブとして扱う。最初はログインが選ばれている", async () => {
    await render(<EmailAuthScreen />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(screen.getByRole("tab", { name: KEY.tabLogin, selected: true })).toBeTruthy();
    expect(screen.getByRole("tab", { name: KEY.tabSignup, selected: false })).toBeTruthy();
    expect(screen.getByTestId(ID.tabLogin)).toBeTruthy();
    expect(screen.getByTestId(ID.tabSignup)).toBeTruthy();
  });

  it("ログイン側: メール・パスワード・送信「ログイン」・「パスワードをお忘れですか？」があり、名前とパスワード条件の一覧は無い", async () => {
    await render(<EmailAuthScreen />);
    expect(screen.getByTestId(ID.email)).toBeTruthy();
    expect(screen.getByTestId(ID.password)).toBeTruthy();
    expect(screen.getByTestId(ID.loginSubmit)).toBeTruthy();
    expect(screen.getByText(KEY.submitLogin)).toBeTruthy();
    expect(screen.getByTestId(ID.forgot)).toBeTruthy();
    expect(screen.queryByTestId(ID.name)).toBeNull();
    expect(screen.queryByText(KEY.requirementsTitle)).toBeNull();
    expect(screen.queryByTestId(ID.signupSubmit)).toBeNull();
  });

  it("新規登録タブを押すと新規登録側になる: 名前・メール・パスワード・条件の一覧・送信「アカウントを作成」", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    expect(screen.getByRole("tab", { name: KEY.tabSignup, selected: true })).toBeTruthy();
    expect(screen.getByRole("tab", { name: KEY.tabLogin, selected: false })).toBeTruthy();
    expect(screen.getByTestId(ID.name)).toBeTruthy();
    expect(screen.getByTestId(ID.email)).toBeTruthy();
    expect(screen.getByTestId(ID.password)).toBeTruthy();
    expect(screen.getByText(KEY.requirementsTitle)).toBeTruthy();
    for (const item of ["minLength", "lowercase", "uppercase", "digit", "symbol"]) {
      expect(screen.getByText(`auth.passwordRequirements.${item}`)).toBeTruthy();
    }
    expect(screen.getByTestId(ID.signupSubmit)).toBeTruthy();
    expect(screen.getByText(KEY.submitSignup)).toBeTruthy();
    expect(screen.queryByTestId(ID.loginSubmit)).toBeNull();
    expect(screen.queryByTestId(ID.forgot)).toBeNull();
  });
});

describe("成功条件 5: 切り替えるとメールアドレスは残り、パスワードとエラーは消える", () => {
  it("ログイン → 新規登録: メールは残り、パスワードは空になり、エラーは消える", async () => {
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, "short"); // 5文字 → エラーを出す
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    expect(screen.getByText('auth.errors.passwordTooShort {"minLength":6}')).toBeTruthy();

    await openSignup();

    expect(valueOf(ID.email)).toBe(EMAIL);
    expect(valueOf(ID.password) ?? "").toBe("");
    expect(screen.queryByText(/auth\.errors\./)).toBeNull();
  });

  it("新規登録 → ログイン: メールは残り、パスワードは空になり、エラーは消える", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup({ name: "   ", password: VALID_PASSWORD }); // 名前が空白だけ → エラー
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    expect(screen.getByText("auth.errors.nameRequired")).toBeTruthy();

    await fireEvent.press(screen.getByTestId(ID.tabLogin));

    expect(screen.getByRole("tab", { name: KEY.tabLogin, selected: true })).toBeTruthy();
    expect(valueOf(ID.email)).toBe(EMAIL);
    expect(valueOf(ID.password) ?? "").toBe("");
    expect(screen.queryByText(/auth\.errors\./)).toBeNull();
  });

  it("サーバーのエラー (誤った組) も切り替えで消える", async () => {
    authHarness.supabaseAuth.signInWithPassword.mockResolvedValue({
      data: {},
      error: { message: "Invalid login credentials" },
    });
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, "Wrong1!");
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(screen.getByText("auth.errors.invalidCredentials")).toBeTruthy());

    await openSignup();

    expect(screen.queryByText("auth.errors.invalidCredentials")).toBeNull();
    expect(valueOf(ID.email)).toBe(EMAIL);
  });
});

describe("成功条件 6: ログイン側 (項目と検証は今のログインと同じ)", () => {
  it("正しい組で送ると signInWithPassword に入力どおりのメールとパスワードを渡す", async () => {
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, VALID_PASSWORD);
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() =>
      expect(authHarness.supabaseAuth.signInWithPassword).toHaveBeenCalledWith({
        email: EMAIL,
        password: VALID_PASSWORD,
      }),
    );
    expect(screen.queryByText(/auth\.errors\./)).toBeNull();
  });

  it("空入力: メールもパスワードも空なら送れない (signInWithPassword を呼ばない)", async () => {
    await render(<EmailAuthScreen />);
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    expect(authHarness.supabaseAuth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("空入力: メールが空白だけなら auth.emailPlaceholder を出し、送らない", async () => {
    await render(<EmailAuthScreen />);
    await type(ID.email, "   ");
    await type(ID.password, VALID_PASSWORD);
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    expect(screen.getByText("auth.emailPlaceholder")).toBeTruthy();
    expect(authHarness.supabaseAuth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("境界: パスワードが5文字なら passwordTooShort (minLength 6) を出し、送らない", async () => {
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, "abcde");
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    expect(screen.getByText('auth.errors.passwordTooShort {"minLength":6}')).toBeTruthy();
    expect(authHarness.supabaseAuth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("境界: パスワードがちょうど6文字なら送る (ログイン側では大文字・記号などの条件は見ない)", async () => {
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, "abcdef");
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(authHarness.supabaseAuth.signInWithPassword).toHaveBeenCalledTimes(1));
  });

  it("誤った組: auth.errors.invalidCredentials を出し、もう一度押せる", async () => {
    authHarness.supabaseAuth.signInWithPassword.mockResolvedValue({
      data: {},
      error: { message: "Invalid login credentials" },
    });
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, "Wrong1!");
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(screen.getByText("auth.errors.invalidCredentials")).toBeTruthy());

    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(authHarness.supabaseAuth.signInWithPassword).toHaveBeenCalledTimes(2));
  });

  it("通信エラー (signInWithPassword が例外): auth.errors.generic を出し、もう一度押せる", async () => {
    authHarness.supabaseAuth.signInWithPassword.mockRejectedValue(new TypeError("Network request failed"));
    await render(<EmailAuthScreen />);
    await type(ID.email, EMAIL);
    await type(ID.password, VALID_PASSWORD);
    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(screen.getByText("auth.errors.generic")).toBeTruthy());

    await fireEvent.press(screen.getByTestId(ID.loginSubmit));
    await waitFor(() => expect(authHarness.supabaseAuth.signInWithPassword).toHaveBeenCalledTimes(2));
  });

  it("「パスワードをお忘れですか？」で /(auth)/forgot-password へ push する", async () => {
    await render(<EmailAuthScreen />);
    await fireEvent.press(screen.getByTestId(ID.forgot));
    expect(authHarness.router.push).toHaveBeenCalledWith("/(auth)/forgot-password");
  });
});

describe("成功条件 7: 新規登録側 (項目と検証は今の新規登録と同じ)", () => {
  it("正しい入力で送ると signUp に名前 (前後の空白を除く)・メール・パスワードを渡し、確認メールの案内を出す", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup({ name: `  ${NAME}  ` });
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));

    await waitFor(() => expect(screen.getByTestId(ID.confirmation)).toBeTruthy());
    expect(authHarness.supabaseAuth.signUp).toHaveBeenCalledTimes(1);
    const arg = authHarness.supabaseAuth.signUp.mock.calls[0]![0] as {
      email: string;
      password: string;
      options: { data: { name: string }; emailRedirectTo: string };
    };
    expect(arg.email).toBe(EMAIL);
    expect(arg.password).toBe(VALID_PASSWORD);
    expect(arg.options.data).toEqual({ name: NAME });
    // 確認メールのリンクはアプリへ戻す (今と同じ)
    expect(arg.options.emailRedirectTo).toBe("swimhubtimer://auth/callback");
  });

  it("空入力: 名前・メール・パスワードのどれかが空なら送れない", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    await type(ID.email, EMAIL);
    await type(ID.password, VALID_PASSWORD);
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    expect(authHarness.supabaseAuth.signUp).not.toHaveBeenCalled();
  });

  it.each([
    ["名前が空白だけ", { name: "   " }, "auth.errors.nameRequired"],
    ["メールが空白だけ", { email: "   " }, "auth.emailPlaceholder"],
    ["境界: パスワードが5文字", { password: "Ab1!c" }, 'auth.errors.passwordTooShort {"minLength":6}'],
    ["小文字が無い", { password: "ABC12!" }, "auth.errors.passwordMissingLowercase"],
    ["大文字が無い", { password: "abc12!" }, "auth.errors.passwordMissingUppercase"],
    ["数字が無い", { password: "Abcde!" }, "auth.errors.passwordMissingDigit"],
    ["記号が無い", { password: "Abc123" }, "auth.errors.passwordMissingSymbol"],
  ])("%s: エラー %s を出し、送らない", async (_label, input, message) => {
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup(input);
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    expect(screen.getByText(message)).toBeTruthy();
    expect(authHarness.supabaseAuth.signUp).not.toHaveBeenCalled();
  });

  it("「ログインに戻る」でログイン側がメールアドレス入力済みで開く (パスワードは空)", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup();
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    await waitFor(() => expect(screen.getByTestId(ID.confirmation)).toBeTruthy());

    expect(screen.getByText(KEY.backToLogin)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(ID.backToLogin));

    expect(screen.getByRole("tab", { name: KEY.tabLogin, selected: true })).toBeTruthy();
    expect(screen.getByTestId(ID.loginSubmit)).toBeTruthy();
    expect(valueOf(ID.email)).toBe(EMAIL);
    expect(valueOf(ID.password) ?? "").toBe("");
    expect(screen.queryByTestId(ID.confirmation)).toBeNull();
    // 画面は移らない (同じ画面の中でログイン側に切り替える)
    expect(navigatedTo()).toEqual([]);
  });

  it("サーバーのエラー (signUp が error を返す) を出し、確認メールの案内は出さず、もう一度押せる", async () => {
    authHarness.supabaseAuth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Too many requests" },
    });
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup();
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    await waitFor(() => expect(screen.getByText("auth.errors.tooManyRequests")).toBeTruthy());
    expect(screen.queryByTestId(ID.confirmation)).toBeNull();

    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    await waitFor(() => expect(authHarness.supabaseAuth.signUp).toHaveBeenCalledTimes(2));
  });
});

describe("成功条件 8: 登録済みのメールで新規登録すると「既に登録されています」", () => {
  it("signUp が identities の空な user を返したら auth.errors.alreadyRegistered を出し、確認メールの案内は出さない", async () => {
    authHarness.supabaseAuth.signUp.mockResolvedValue(SIGN_UP_ALREADY_REGISTERED);
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup();
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));

    await waitFor(() => expect(screen.getByText("auth.errors.alreadyRegistered")).toBeTruthy());
    expect(screen.queryByTestId(ID.confirmation)).toBeNull();
  });

  it("signUp が「User already registered」のエラーを返したときも auth.errors.alreadyRegistered を出す", async () => {
    authHarness.supabaseAuth.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered" },
    });
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup();
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    await waitFor(() => expect(screen.getByText("auth.errors.alreadyRegistered")).toBeTruthy());
    expect(screen.queryByTestId(ID.confirmation)).toBeNull();
  });

  it("対照: identities が1件あれば (新規) 「既に登録されています」は出ず、確認メールの案内が出る", async () => {
    authHarness.supabaseAuth.signUp.mockResolvedValue(SIGN_UP_SENT);
    await render(<EmailAuthScreen />);
    await openSignup();
    await fillSignup();
    await fireEvent.press(screen.getByTestId(ID.signupSubmit));
    await waitFor(() => expect(screen.getByTestId(ID.confirmation)).toBeTruthy());
    expect(screen.queryByText("auth.errors.alreadyRegistered")).toBeNull();
  });
});

describe("成功条件 9: 新規登録側に同意文がある", () => {
  it("新規登録側に同意文があり、「利用規約」「プライバシーポリシー」を押すとそれぞれのページを開く", async () => {
    await render(<EmailAuthScreen />);
    await openSignup();
    expect(screen.getByText(TERMS_AGREE_TEXT)).toBeTruthy();
    await fireEvent.press(screen.getByText("auth.terms"));
    await fireEvent.press(screen.getByText("privacy.title"));
    expect(authHarness.openURL.mock.calls.map((c) => c[0])).toEqual([
      "https://timer.swim-hub.app/terms",
      "https://timer.swim-hub.app/privacy",
    ]);
  });
});

describe("成功条件 10: 「直近で利用」は入口にだけ置く", () => {
  it.each(["login", "signup"] as const)("前回がメールでも、メール画面の %s 側には出さない", async (tab) => {
    saveLastLoginMethod("email");
    await render(<EmailAuthScreen />);
    if (tab === "signup") await openSignup();
    // バッジは読み上げから隠す作りなので、隠れた要素も含めて探す (含めないと出ていても見つからず素通りする)
    const hidden = { includeHiddenElements: true } as const;
    expect(screen.queryByText(/auth\.loginMethod\.lastUsed/, hidden)).toBeNull();
    expect(screen.queryByTestId("login-last-used-email", hidden)).toBeNull();
    // 読み上げラベルにも入れない
    for (const button of screen.getAllByRole("button")) {
      expect(String(button.props.accessibilityLabel ?? "")).not.toContain("auth.loginMethod.lastUsed");
    }
  });
});

describe("成功条件 12: メール画面から入口へ戻れる", () => {
  it("戻るボタン (email-auth-back-button・読み上げ common.back) で入口へ戻る", async () => {
    setCanGoBack(true);
    await render(<EmailAuthScreen />);
    const back = screen.getByTestId(ID.back);
    expect(back.props.accessibilityLabel).toBe("common.back");
    await fireEvent.press(back);

    // 入口から push で来ているので back で戻る。戻り先が無い場合に入口へ明示的に移る実装も許す
    const wentToEntry =
      authHarness.router.back.mock.calls.length === 1 ||
      navigatedTo().includes("/(auth)/get-started");
    expect(wentToEntry).toBe(true);
    expect(navigatedTo().filter((d) => d !== "/(auth)/get-started")).toEqual([]);
  });
});

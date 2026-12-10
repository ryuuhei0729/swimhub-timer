/**
 * 新しいパスワードの設定 /[locale]/update-password (新設・noindex) — ログインと新規登録の入口を1画面にまとめる
 * Sprint Contract (swim-hub/docs/specs/auth-entry.md) 2-3 の T web。
 *   - 新しいパスワード (今の条件の一覧表示つき) を入れて更新し、ホーム (/[locale]) へ
 *   - recovery のセッションが無い人が開いたら入口 (/[locale]/login) へ送る
 *   - noindex。middleware の「ログイン済みなら入口からホームへ」の対象に入れない (lib/supabase/__tests__/middleware.test.ts)
 *   成功条件 16: メールのリンクから新しいパスワードを設定できる。recovery のセッションが無いまま開くと入口へ送られる
 *
 * 文言は mobile と同じ意味のキーを使い回す (契約 4 章): 新しいパスワードを設定する画面は auth.resetPassword.*。
 * 確認用の2つ目の入力欄があり、1つ目と食い違えば更新しない (describe「確認用の入力欄」)。
 * 本物の I18nProvider・AuthProvider を通し、Supabase のクライアントだけを偽物にする (authPageHarness)。
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import i18next from "i18next";
import {
  SIGNED_IN,
  authPage,
  renderAuthPage,
  resetAuthPageHarness,
  setSession,
  tr,
} from "@/__tests__/fixtures/authPageHarness";
import { resolveRobots } from "@/__tests__/fixtures/pageMetadata";
import UpdatePasswordPage from "../page";

beforeEach(() => {
  resetAuthPageHarness();
});

async function renderSignedIn() {
  setSession(SIGNED_IN);
  const result = await renderAuthPage(<UpdatePasswordPage />);
  await screen.findByRole("heading", { name: tr("auth.resetPassword.title") });
  return result;
}

const passwordInputs = () => [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')];
const submit = () => screen.getByRole("button", { name: tr("auth.resetPassword.submit") });

function enter(password: string) {
  const inputs = passwordInputs();
  if (inputs.length === 0) throw new Error("パスワードの入力欄が無い");
  for (const el of inputs) fireEvent.change(el, { target: { value: password } });
}

function navigated(): string[] {
  return [...authPage.router.replace.mock.calls, ...authPage.router.push.mock.calls].map((c) => String(c[0]));
}

/** ja の auth.errors.* の文言のどれかが出ているか */
function someAuthErrorShown(): boolean {
  const errors = i18next.getResourceBundle("ja", "translation").auth.errors as Record<string, string>;
  return Object.keys(errors).some(
    (k) => screen.queryByText(tr(`auth.errors.${k}`, { minLength: 6 })) !== null,
  );
}

describe("recovery のセッションが無いまま開くと入口へ送る", () => {
  it("未ログインで開くと /ja/login へ送り、更新の画面は出さない", async () => {
    setSession(null);
    await renderAuthPage(<UpdatePasswordPage />);
    await waitFor(() => expect(navigated()).toContain("/ja/login"));
    expect(passwordInputs()).toHaveLength(0);
    expect(authPage.auth.updateUser).not.toHaveBeenCalled();
  });
});

describe("新しいパスワードを設定する", () => {
  it("新しいパスワードの入力欄 (new-password) と、今の条件の一覧がある", async () => {
    await renderSignedIn();
    expect(passwordInputs().length).toBeGreaterThanOrEqual(1);
    expect(passwordInputs()[0]).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText(tr("auth.passwordRequirements.title"))).toBeInTheDocument();
    for (const item of ["minLength", "lowercase", "uppercase", "digit", "symbol"]) {
      expect(screen.getByText(tr(`auth.passwordRequirements.${item}`))).toBeInTheDocument();
    }
  });

  it("条件を満たすパスワード (境界: ちょうど6文字) で更新し、ホーム /ja へ移る", async () => {
    await renderSignedIn();
    enter("Abc12!");
    fireEvent.click(submit());
    await waitFor(() => expect(authPage.auth.updateUser).toHaveBeenCalledWith({ password: "Abc12!" }));
    await waitFor(() => expect(navigated()).toContain("/ja"));
  });

  it.each([
    ["境界: 5文字", "Ab1!c", "auth.errors.passwordTooShort"],
    ["小文字が無い", "ABC12!", "auth.errors.passwordMissingLowercase"],
    ["大文字が無い", "abc12!", "auth.errors.passwordMissingUppercase"],
    ["数字が無い", "Abcde!", "auth.errors.passwordMissingDigit"],
    ["記号が無い", "Abc123", "auth.errors.passwordMissingSymbol"],
  ])("%s: エラー %s を出し、更新しない", async (_label, password, key) => {
    await renderSignedIn();
    enter(password);
    fireEvent.click(submit());
    expect(await screen.findByText(tr(key, { minLength: 6 }))).toBeInTheDocument();
    expect(authPage.auth.updateUser).not.toHaveBeenCalled();
    expect(navigated()).not.toContain("/ja");
  });

  // 確認用の2つ目の入力欄は契約に無く、実装で足したもの (Developer の判断)。足した以上、食い違いでは更新しない
  // (enter() は全欄に同じ値を入れるので、上のテストだけでは照合を消しても赤くならなかった)
  describe("確認用の入力欄", () => {
    function enterPair(password: string, confirm: string) {
      const [first, second] = passwordInputs();
      expect(second).toBeDefined();
      fireEvent.change(first!, { target: { value: password } });
      fireEvent.change(second!, { target: { value: confirm } });
    }

    it("新しいパスワードと確認用の2欄がある", async () => {
      await renderSignedIn();
      expect(passwordInputs()).toHaveLength(2);
    });

    it("確認欄が食い違うと passwordMismatch を出し、更新しない", async () => {
      await renderSignedIn();
      enterPair("Abc12!", "Abc12?");
      fireEvent.click(submit());
      expect(await screen.findByText(tr("auth.errors.passwordMismatch"))).toBeInTheDocument();
      expect(authPage.auth.updateUser).not.toHaveBeenCalled();
      expect(navigated()).not.toContain("/ja");
    });

    it("境界: 確認欄だけが空なら更新しない", async () => {
      await renderSignedIn();
      enterPair("Abc12!", "");
      fireEvent.click(submit());
      await Promise.resolve();
      expect(authPage.auth.updateUser).not.toHaveBeenCalled();
    });

    it("食い違いを直すと更新できる (エラーの後にもう一度押せる)", async () => {
      await renderSignedIn();
      enterPair("Abc12!", "Abc12?");
      fireEvent.click(submit());
      expect(await screen.findByText(tr("auth.errors.passwordMismatch"))).toBeInTheDocument();
      enterPair("Abc12!", "Abc12!");
      fireEvent.click(submit());
      await waitFor(() => expect(authPage.auth.updateUser).toHaveBeenCalledWith({ password: "Abc12!" }));
    });
  });

  it("空入力: 更新しない", async () => {
    await renderSignedIn();
    fireEvent.click(submit());
    await Promise.resolve();
    expect(authPage.auth.updateUser).not.toHaveBeenCalled();
  });

  it("更新に失敗したら (リンクの期限切れなど) エラーを出し、ホームへは移らず、もう一度押せる", async () => {
    authPage.auth.updateUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error("Auth session missing!"), { status: 401 }),
    });
    await renderSignedIn();
    enter("Abc12!");
    fireEvent.click(submit());
    await waitFor(() => expect(someAuthErrorShown()).toBe(true));
    expect(navigated()).not.toContain("/ja");

    expect(submit()).not.toBeDisabled();
    fireEvent.click(submit());
    await waitFor(() => expect(authPage.auth.updateUser).toHaveBeenCalledTimes(2));
  });
});

describe("noindex", () => {
  it("/[locale]/update-password の metadata は robots.index=false", async () => {
    const robots = await resolveRobots(
      () => import("../layout"),
      () => import("../page"),
    );
    expect(robots).toMatchObject({ index: false });
  });
});

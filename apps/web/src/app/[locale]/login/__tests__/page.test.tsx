/**
 * 入口 /[locale]/login — ログインと新規登録の入口を1画面にまとめる Sprint Contract
 * (swim-hub/docs/specs/auth-entry.md) の T web。今の login ページの中のメール入力と「ログイン / 新規登録」の切り替えは
 * メール画面 (/[locale]/login/email) へ移す。
 *   成功条件 1 : 見出しはアプリ名「SwimHub Timer」(auth.entry.title) の1つだけ。メール入力欄と切り替えのリンクは無い
 *   成功条件 2 : ボタンは Apple → Google → メールの順。文言は「〜で続ける」
 *   成功条件 3 : Apple・Google は今と同じ OAuth (signInWithOAuth、login_method つきのコールバック) を呼ぶ
 *   成功条件 4 : 「メールアドレスで続ける」で /[locale]/login/email へ (ブラウザの戻るで戻れるように push かリンク)
 *   成功条件 9 : 規約とプライバシーポリシーへの同意文 (リンクつき)
 *   成功条件 10: 「直近で利用」は前回の手段のボタン1つにだけ付き、読み上げにも入る
 *   成功条件 13: ログイン済みならホーム (/[locale]) へ送る
 *   2-1        : 1つの処理中は他のボタンを押せない。エラー表示 (?error=) は今の出し方のまま
 *
 * 本物の I18nProvider・AuthProvider を通し、Supabase のクライアントだけを偽物にする (authPageHarness)。
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIGNED_IN,
  authPage,
  control,
  isInert,
  navigationTarget,
  renderAuthPage,
  resetAuthPageHarness,
  setSearchParams,
  setSession,
  spokenText,
  tr,
} from "@/__tests__/fixtures/authPageHarness";
import { setLastLoginMethod, type LoginMethod } from "@/lib/lastLoginMethod";
import LoginPage from "../page";

const ENTRY_KEY: Record<LoginMethod, string> = {
  apple: "auth.entry.withApple",
  google: "auth.entry.withGoogle",
  email: "auth.entry.withEmail",
};

beforeEach(() => {
  resetAuthPageHarness();
});

async function renderEntry(locale: "ja" | "en" = "ja") {
  const result = await renderAuthPage(<LoginPage />, { locale });
  await screen.findByRole("heading", { name: tr("auth.entry.title", undefined, locale) });
  return result;
}

describe("成功条件 1: 見出しはアプリ名だけで、メール入力欄と切り替えのリンクが無い", () => {
  it("見出しは auth.entry.title の1つだけ (「アカウント作成」「ログイン」の題が無い)", async () => {
    await renderEntry();
    const headings = screen.getAllByRole("heading");
    expect(headings.map((h) => h.textContent)).toEqual([tr("auth.entry.title")]);
  });

  it("3アプリ共通アカウントの案内 (auth.entry.crossAppNotice) が出る", async () => {
    await renderEntry();
    expect(screen.getByText(tr("auth.entry.crossAppNotice"))).toBeInTheDocument();
  });

  it("入口にメール・パスワード・名前の入力欄が無い (メール画面へ移した)", async () => {
    const { container } = await renderEntry();
    expect(container.querySelector("input")).toBeNull();
  });

  it("「アカウントをお持ちでない方はこちら」「アカウントをお持ちの方はこちら」の切り替えが無い", async () => {
    await renderEntry();
    expect(screen.queryByText("アカウントをお持ちでない方はこちら")).toBeNull();
    expect(screen.queryByText("アカウントをお持ちの方はこちら")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("en でも見出しは en の auth.entry.title の1つだけ", async () => {
    await renderEntry("en");
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      tr("auth.entry.title", undefined, "en"),
    ]);
  });
});

describe("成功条件 2: ボタンは Apple → Google → メールの順で、文言は「〜で続ける」", () => {
  it("Apple → Google → メールの順に並ぶ", async () => {
    await renderEntry();
    const [apple, google, email] = (["apple", "google", "email"] as const).map((m) =>
      control(tr(ENTRY_KEY[m])),
    );
    expect(apple!.compareDocumentPosition(google!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(google!.compareDocumentPosition(email!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("成功条件 3: Apple・Google は今と同じ OAuth を呼ぶ", () => {
  it.each([
    ["apple", "auth.entry.withApple"],
    ["google", "auth.entry.withGoogle"],
  ] as const)("%s のボタン (%s): signInWithOAuth をその provider で1回呼び、コールバックに login_method を付ける", async (provider, key) => {
    await renderEntry();
    fireEvent.click(control(tr(key)));
    await waitFor(() => expect(authPage.auth.signInWithOAuth).toHaveBeenCalledTimes(1));
    const arg = authPage.auth.signInWithOAuth.mock.calls[0]![0] as {
      provider: string;
      options: { redirectTo: string };
    };
    expect(arg.provider).toBe(provider);
    expect(arg.options.redirectTo).toBe(
      `${window.location.origin}/api/auth/callback?login_method=${provider}`,
    );
  });

  it("OAuth の開始に失敗したらエラーを出し、もう一度押せる", async () => {
    authPage.auth.signInWithOAuth.mockResolvedValue({ data: {}, error: new Error("boom") });
    await renderEntry();
    fireEvent.click(control(tr("auth.entry.withGoogle")));
    expect(await screen.findByText(tr("auth.errors.generic"))).toBeInTheDocument();
    expect(isInert(control(tr("auth.entry.withGoogle")))).toBe(false);
    fireEvent.click(control(tr("auth.entry.withGoogle")));
    await waitFor(() => expect(authPage.auth.signInWithOAuth).toHaveBeenCalledTimes(2));
  });
});

describe("成功条件 4: 「メールアドレスで続ける」でメール画面へ", () => {
  it("ja: /ja/login/email へ (replace ではない)", async () => {
    await renderEntry();
    expect(navigationTarget(control(tr("auth.entry.withEmail")))).toBe("/ja/login/email");
    expect(authPage.router.replace).not.toHaveBeenCalled();
  });

  it("en: /en/login/email へ (ロケールを保つ)", async () => {
    await renderEntry("en");
    expect(navigationTarget(control(tr("auth.entry.withEmail", undefined, "en")))).toBe("/en/login/email");
  });
});

describe("2-1: 1つの処理中は他のボタンを押せない", () => {
  it("Google の処理中は Apple とメールを押せない", async () => {
    authPage.auth.signInWithOAuth.mockReturnValue(new Promise(() => {})); // 終わらない
    await renderEntry();
    fireEvent.click(control(tr("auth.entry.withGoogle")));
    await waitFor(() => expect(isInert(control(tr("auth.entry.withApple")))).toBe(true));
    expect(isInert(control(tr("auth.entry.withEmail")))).toBe(true);

    fireEvent.click(control(tr("auth.entry.withApple")));
    expect(authPage.auth.signInWithOAuth).toHaveBeenCalledTimes(1);
  });

  it("対照: 処理中でなければ、どのボタンも押せる", async () => {
    await renderEntry();
    for (const key of Object.values(ENTRY_KEY)) {
      expect(isInert(control(tr(key)))).toBe(false);
    }
  });

  it("?error=access_denied で来たら、そのエラーを出す (今の出し方のまま)", async () => {
    setSearchParams("error=access_denied");
    await renderEntry();
    expect(screen.getByText(tr("auth.errors.accessDenied"))).toBeInTheDocument();
  });
});

describe("成功条件 9: 入口に同意文がある", () => {
  it("「利用規約」は /ja/terms、「プライバシーポリシー」は /ja/privacy へのリンク", async () => {
    await renderEntry();
    expect(screen.getByRole("link", { name: tr("auth.terms") })).toHaveAttribute("href", "/ja/terms");
    expect(screen.getByRole("link", { name: tr("privacy.title") })).toHaveAttribute("href", "/ja/privacy");
  });
});

describe("成功条件 10: 「直近で利用」は前回の手段のボタン1つにだけ付く", () => {
  it("記録が無ければどこにも出ない", async () => {
    await renderEntry();
    // Cookie はハイドレーション後に読むので、読み終わるまで待ってから数える
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryAllByText(tr("auth.loginMethod.lastUsed"))).toHaveLength(0);
  });

  it.each(["apple", "google", "email"] as const)(
    "前回が %s なら、そのボタンにだけ付き、読み上げにも入る",
    async (last) => {
      setLastLoginMethod(last);
      await renderEntry();
      const label = tr("auth.loginMethod.lastUsed");
      await waitFor(() => expect(screen.getAllByText(label)).toHaveLength(1));

      for (const method of ["apple", "google", "email"] as const) {
        const spoken = spokenText(control(tr(ENTRY_KEY[method])));
        if (method === last) {
          expect(spoken).toContain(label);
        } else {
          expect(spoken).not.toContain(label);
        }
      }
    },
  );
});

describe("成功条件 13: ログイン済みならホームへ送る", () => {
  it("ログイン済みで入口を開くと /ja へ replace する", async () => {
    setSession(SIGNED_IN);
    await renderAuthPage(<LoginPage />);
    await waitFor(() => expect(authPage.router.replace).toHaveBeenCalledWith("/ja"));
  });
});

// Sprint Contract (2026-12-11 セキュリティ修正) F7-2: 保護者アカウントは AuthProvider でサインアウトされ、
// /{locale}/login?error=guardian_not_allowed に送られる。ログイン画面はその理由 (auth.guardianNotAllowed) を出す。
// 汎用のエラー (auth.errors.generic) では「なぜ入れないか」が分からないので、それは出さない。
describe("F7-2: ?error=guardian_not_allowed で来たら、保護者アカウントでは使えない理由を出す", () => {
  it.each(["ja", "en"] as const)("%s: auth.guardianNotAllowed.description を出し、汎用のエラーは出さない", async (locale) => {
    setSearchParams("error=guardian_not_allowed");
    await renderEntry(locale);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(tr("auth.guardianNotAllowed.description", undefined, locale));
    expect(alert).not.toHaveTextContent(tr("auth.errors.generic", undefined, locale));
  });

  it("ja: 保護者のまま (ログイン済み) ではないので、ホームへは送らない", async () => {
    setSearchParams("error=guardian_not_allowed");
    await renderEntry("ja");

    await screen.findByRole("alert");
    expect(authPage.router.replace).not.toHaveBeenCalled();
  });
});

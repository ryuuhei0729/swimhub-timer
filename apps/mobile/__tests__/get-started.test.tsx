/**
 * 入口 (app/(auth)/get-started.tsx) — ログインと新規登録の入口を1画面にまとめる Sprint Contract
 * (swim-hub/docs/specs/auth-entry.md) の T mobile。
 *   成功条件 1 : タイトルは「SwimHub Timerへようこそ」(auth.entry.title) だけ。「アカウント作成」「ログイン」の題と、
 *                「アカウントをお持ちの方は ログイン」の行き来 (get-started-login-link) は無い
 *   成功条件 2 : ボタンは Apple → Google → メールの順。文言は「〜で続ける」(auth.entry.withApple / withGoogle / withEmail)
 *   成功条件 3 : Apple・Google は今と同じサインインの関数を呼ぶ
 *   成功条件 4 : 「メールアドレスで続ける」で /(auth)/email へ push する (戻れるように replace ではない)
 *   成功条件 9 : 規約とプライバシーポリシーへの同意文がある
 *   成功条件 10: 「直近で利用」は前回の手段のボタン1つにだけ付き、そのボタンの読み上げラベルにも入る
 *   成功条件 11: 計測依頼 (swimhubtimer://measure) を未ログインで受けると、案内とキャンセルが出る (トラック1 から引き継ぎ)
 *   成功条件 12: 戻るボタンは戻り先があるときだけ出す (get-started-back-button)
 *   2-1        : 1つの処理中は他のボタンを押せない。Apple は iOS だけ
 *
 * 旧版 (トラック1 ゲスト廃止) の「ログイン」リンクで login-method へ push するテストは、
 * login-method を消して入口を1つにしたので「行き来のリンクが無い」に置き換えた。
 * ゲストで始める手段が無いことと、計測依頼の案内・キャンセルのテストは引き継いでいる。
 *
 * 文言はキーで探す (authScreenHarness の react-i18next はキーを返す)。キーの5ロケールの訳は require-login-i18n.test.ts。
 */
import React from "react";
import { Platform } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import {
  TERMS_AGREE_TEXT,
  authHarness,
  navigatedTo,
  resetAuthHarness,
  setCanGoBack,
  setOAuthState,
} from "./authScreenHarness";
import GetStartedScreen from "../app/(auth)/get-started";
import { saveLastLoginMethod, type LoginMethod } from "../lib/lastLoginMethod";
import {
  MEASURE_REQUEST_TTL_MS,
  clearMeasureRequest,
  getMeasureRequest,
  saveMeasureRequest,
} from "../stores/measure-request-store";

const KEY = {
  title: "auth.entry.title",
  crossAppNotice: "auth.entry.crossAppNotice",
  withApple: "auth.entry.withApple",
  withGoogle: "auth.entry.withGoogle",
  withEmail: "auth.entry.withEmail",
  lastUsed: "auth.loginMethod.lastUsed",
} as const;

const EMAIL_BUTTON_ID = "login-email-method-button";
const BACK_BUTTON_ID = "get-started-back-button";
const NOTICE_ID = "get-started-measure-request-notice";
const CANCEL_ID = "get-started-measure-request-cancel";
const BADGE_ID: Record<LoginMethod, string> = {
  apple: "login-last-used-apple",
  google: "login-last-used-google",
  email: "login-last-used-email",
};
const BUTTON_KEY: Record<LoginMethod, string> = {
  apple: KEY.withApple,
  google: KEY.withGoogle,
  email: KEY.withEmail,
};

const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const RETURN_URL = `swimhub://timer-result/${REQUEST_ID}`;
const REQUEST = { requestId: REQUEST_ID, distance: 100, returnUrl: RETURN_URL };

type Host = { props: Record<string, unknown> };

/** ボタンの読み上げラベル (accessibilityLabel / aria-label) */
function labelOf(el: Host): string {
  return String(el.props.accessibilityLabel ?? el.props["aria-label"] ?? "");
}

/** 手段のボタン (読み上げラベルが手段のキーで始まるボタン)。0件・2件以上なら失敗させる */
function methodButton(method: LoginMethod): Host {
  const matches = (screen.getAllByRole("button") as unknown as Host[]).filter((b) =>
    labelOf(b).startsWith(BUTTON_KEY[method]),
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

beforeEach(() => {
  resetAuthHarness();
  clearMeasureRequest();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("成功条件 1: タイトルは「<アプリ名>へようこそ」だけで、行き来のリンクが無い", () => {
  it("タイトル auth.entry.title と、3アプリ共通アカウントの案内 auth.entry.crossAppNotice が出る", async () => {
    await render(<GetStartedScreen />);
    expect(screen.getByText(KEY.title)).toBeTruthy();
    expect(screen.getByText(KEY.crossAppNotice)).toBeTruthy();
  });

  it.each([
    // 旧 get-started の題・サブタイトル (「アカウント作成」「SwimHub Timerを始めましょう」)
    "auth.getStarted.title",
    "auth.getStarted.subtitle",
    // 旧 login-method の題 (「ログイン」)
    "auth.loginMethod.title",
    "auth.loginMethod.subtitle",
    // 行き来 (「アカウントをお持ちの方は ログイン」「お持ちでない方は 新規登録」)
    "auth.getStarted.haveAccount",
    "auth.getStarted.loginLink",
    "auth.loginMethod.noAccount",
    "auth.loginMethod.signup",
  ])("旧画面の文言 %s を出さない", async (key) => {
    await render(<GetStartedScreen />);
    expect(screen.queryByText(new RegExp(key.replace(/\./g, "\\.")))).toBeNull();
    expect(screen.queryByLabelText(key)).toBeNull();
  });

  it("「ログイン」リンク (get-started-login-link) が無い", async () => {
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId("get-started-login-link")).toBeNull();
  });

  it("ゲストで始める手段 (get-started-guest-button・auth.continueAsGuest) が無い (トラック1 から引き継ぎ)", async () => {
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId("get-started-guest-button")).toBeNull();
    expect(screen.queryByText("auth.continueAsGuest")).toBeNull();
  });

  it("どのボタンやリンクを押しても /(app) へは移らない (ログインせずに中へ入る経路が無い)", async () => {
    setCanGoBack(true);
    await render(<GetStartedScreen />);
    for (const el of [...screen.queryAllByRole("button"), ...screen.queryAllByRole("link")]) {
      await fireEvent.press(el);
    }
    expect(navigatedTo().filter((d) => d.startsWith("/(app)"))).toEqual([]);
  });
});

describe("成功条件 2: ボタンは Apple → Google → メールの順で、文言は「〜で続ける」", () => {
  it("3つのボタンが Apple → Google → メールの順に並ぶ", async () => {
    await render(<GetStartedScreen />);
    const labels = (screen.getAllByRole("button") as unknown as Host[]).map(labelOf);
    const order = [KEY.withApple, KEY.withGoogle, KEY.withEmail].map((k) =>
      labels.findIndex((l) => l.startsWith(k)),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("ボタンの表示文言は auth.entry.withApple / withGoogle / withEmail", async () => {
    await render(<GetStartedScreen />);
    expect(screen.getByText(KEY.withApple)).toBeTruthy();
    expect(screen.getByText(KEY.withGoogle)).toBeTruthy();
    expect(screen.getByText(KEY.withEmail)).toBeTruthy();
  });

  it("メールのボタンは testID login-email-method-button (Maestro の login subflow が使う)", async () => {
    await render(<GetStartedScreen />);
    expect(screen.getByTestId(EMAIL_BUTTON_ID)).toBeTruthy();
  });

  it("Android では Apple のボタンを出さない (条件は今のまま)", async () => {
    const original = Platform.OS;
    Object.defineProperty(Platform, "OS", { get: () => "android", configurable: true });
    setOAuthState({ appleAvailable: false });
    try {
      await render(<GetStartedScreen />);
      expect(screen.queryByText(KEY.withApple)).toBeNull();
      expect(screen.getByText(KEY.withGoogle)).toBeTruthy();
      expect(screen.getByText(KEY.withEmail)).toBeTruthy();
    } finally {
      Object.defineProperty(Platform, "OS", { get: () => original, configurable: true });
    }
  });
});

describe("成功条件 3・4: 押したときの動き", () => {
  it("Apple を押すと signInWithApple を1回呼び、Google は呼ばない", async () => {
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByText(KEY.withApple));
    expect(authHarness.signInWithApple).toHaveBeenCalledTimes(1);
    expect(authHarness.signInWithGoogle).not.toHaveBeenCalled();
  });

  it("Google を押すと signInWithGoogle を1回呼び、Apple は呼ばない", async () => {
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByText(KEY.withGoogle));
    expect(authHarness.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(authHarness.signInWithApple).not.toHaveBeenCalled();
  });

  it("「メールアドレスで続ける」で /(auth)/email へ push する (replace ではない。メール画面から戻れるように)", async () => {
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(EMAIL_BUTTON_ID));
    expect(authHarness.router.push).toHaveBeenCalledTimes(1);
    expect(authHarness.router.push).toHaveBeenCalledWith("/(auth)/email");
    expect(authHarness.router.replace).not.toHaveBeenCalled();
  });

  it("消した画面 (login-method・email-login・email-signup) へはどのボタンからも行かない", async () => {
    setCanGoBack(true);
    await render(<GetStartedScreen />);
    for (const el of [...screen.queryAllByRole("button"), ...screen.queryAllByRole("link")]) {
      await fireEvent.press(el);
    }
    const old = navigatedTo().filter((d) => /login-method|email-login|email-signup/.test(d));
    expect(old).toEqual([]);
  });
});

describe("2-1: 1つの処理中は他のボタンを押せない", () => {
  it("Google の処理中は、Apple とメールを押しても何も起きない", async () => {
    setOAuthState({ googleLoading: true });
    await render(<GetStartedScreen />);
    await fireEvent.press(methodButton("apple") as never);
    await fireEvent.press(screen.getByTestId(EMAIL_BUTTON_ID));
    expect(authHarness.signInWithApple).not.toHaveBeenCalled();
    expect(authHarness.router.push).not.toHaveBeenCalled();
  });

  it("Apple の処理中は、Google とメールを押しても何も起きない", async () => {
    setOAuthState({ appleLoading: true });
    await render(<GetStartedScreen />);
    await fireEvent.press(methodButton("google") as never);
    await fireEvent.press(screen.getByTestId(EMAIL_BUTTON_ID));
    expect(authHarness.signInWithGoogle).not.toHaveBeenCalled();
    expect(authHarness.router.push).not.toHaveBeenCalled();
  });

  it("処理中でなければ、メールのボタンは押せる (上の2件が「いつも押せない」で通らないための対照)", async () => {
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(EMAIL_BUTTON_ID));
    expect(authHarness.router.push).toHaveBeenCalledWith("/(auth)/email");
  });

  it("Google のエラーは入口に出る (エラー表示は今の出し方のまま)", async () => {
    setOAuthState({ googleError: "Google のエラー" });
    await render(<GetStartedScreen />);
    expect(screen.getByText("Google のエラー")).toBeTruthy();
  });
});

describe("成功条件 9: 入口に規約とプライバシーポリシーへの同意文がある", () => {
  it("同意文の中の「利用規約」「プライバシーポリシー」を押すと、それぞれのページを開く", async () => {
    await render(<GetStartedScreen />);
    expect(screen.getByText(TERMS_AGREE_TEXT)).toBeTruthy();
    await fireEvent.press(screen.getByText("auth.terms"));
    await fireEvent.press(screen.getByText("privacy.title"));
    expect(authHarness.openURL.mock.calls.map((c) => c[0])).toEqual([
      "https://timer.swim-hub.app/terms",
      "https://timer.swim-hub.app/privacy",
    ]);
  });
});

// バッジ (LastUsedBadge) は読み上げから隠してあり (accessibilityElementsHidden・importantForAccessibility)、
// 「直近で利用」はボタンの読み上げラベルで伝える (二重読みを避ける既存の作り)。
// 隠れた要素は既定のクエリでは見つからず「0個」で素通りするので、バッジは includeHiddenElements で引く。
const HIDDEN = { includeHiddenElements: true } as const;

describe("成功条件 10: 「直近で利用」は前回の手段のボタン1つにだけ付く", () => {
  it("記録が無ければ、どのボタンにも付かない", async () => {
    await render(<GetStartedScreen />);
    expect(screen.queryAllByText(KEY.lastUsed, HIDDEN)).toHaveLength(0);
    for (const method of ["apple", "google", "email"] as const) {
      expect(screen.queryByTestId(BADGE_ID[method], HIDDEN)).toBeNull();
      expect(labelOf(methodButton(method))).not.toContain(KEY.lastUsed);
    }
  });

  it.each(["apple", "google", "email"] as const)(
    "前回が %s なら、そのボタンにだけラベルが付き、読み上げラベルにも入る",
    async (last) => {
      saveLastLoginMethod(last);
      await render(<GetStartedScreen />);

      // バッジは画面に1つだけで、前回の手段のもの
      expect(screen.getAllByText(KEY.lastUsed, HIDDEN)).toHaveLength(1);
      expect(screen.getByTestId(BADGE_ID[last], HIDDEN)).toBeTruthy();
      // バッジ自体は読み上げ対象外
      expect(screen.queryByTestId(BADGE_ID[last])).toBeNull();
      for (const method of ["apple", "google", "email"] as const) {
        const label = labelOf(methodButton(method));
        if (method === last) {
          expect(label).toContain(KEY.lastUsed);
        } else {
          expect(screen.queryByTestId(BADGE_ID[method], HIDDEN)).toBeNull();
          expect(label).not.toContain(KEY.lastUsed);
        }
      }
      // 読み上げラベルに「直近で利用」を含むボタンも1つだけ
      const labelled = (screen.getAllByRole("button") as unknown as Host[]).filter((b) =>
        labelOf(b).includes(KEY.lastUsed),
      );
      expect(labelled).toHaveLength(1);
    },
  );
});

describe("成功条件 12: 戻るボタンは戻り先があるときだけ出す", () => {
  it("戻り先が無い (起動直後に AuthGate が replace で出した) ときは出さない", async () => {
    setCanGoBack(false);
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId(BACK_BUTTON_ID)).toBeNull();
    expect(screen.queryByLabelText("common.back")).toBeNull();
    // 画面自体は出ている
    expect(screen.getByText(KEY.title)).toBeTruthy();
  });

  it("戻り先がある (push で来た) ときは出し、押すと戻る", async () => {
    setCanGoBack(true);
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(BACK_BUTTON_ID));
    expect(authHarness.router.back).toHaveBeenCalledTimes(1);
  });
});

describe("成功条件 11: SwimHub からの計測依頼があるとき (トラック1 から引き継ぎ)", () => {
  it("依頼があることを知らせる1行と「キャンセルして戻る」を出す", async () => {
    saveMeasureRequest(REQUEST);
    await render(<GetStartedScreen />);
    expect(screen.getByTestId(NOTICE_ID)).toBeTruthy();
    expect(screen.getByText(/handoff\.measureRequestLoginNotice/)).toBeTruthy();
    expect(screen.getByTestId(CANCEL_ID)).toBeTruthy();
    expect(screen.getByText(/handoff\.cancelAndReturn/)).toBeTruthy();
  });

  it("依頼があっても、ログインの手段 (Apple・Google・メール) は出たまま", async () => {
    saveMeasureRequest(REQUEST);
    await render(<GetStartedScreen />);
    expect(screen.getByText(KEY.withApple)).toBeTruthy();
    expect(screen.getByText(KEY.withGoogle)).toBeTruthy();
    expect(screen.getByTestId(EMAIL_BUTTON_ID)).toBeTruthy();
  });

  it("依頼が無ければ1行もキャンセルも出ない", async () => {
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
    expect(screen.queryByText(/handoff\.measureRequestLoginNotice/)).toBeNull();
  });

  it("「キャンセルして戻る」で依頼を消し、returnUrl を開く。1行とキャンセルは消え、ログインへは進まない", async () => {
    saveMeasureRequest(REQUEST);
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(CANCEL_ID));

    expect(getMeasureRequest()).toBeNull();
    expect(authHarness.openURL.mock.calls.map((c) => c[0])).toEqual([RETURN_URL]);
    await waitFor(() => expect(screen.queryByTestId(NOTICE_ID)).toBeNull());
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
    expect(navigatedTo()).toEqual([]);
  });

  it("入口を表示中に measure が届いたら (起動中の url イベント)、その場で1行が出る", async () => {
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    await act(async () => {
      saveMeasureRequest(REQUEST);
    });
    expect(screen.getByTestId(NOTICE_ID)).toBeTruthy();
  });

  it("境界: 未ログインで measure を2回受けたら、キャンセルは後の依頼の returnUrl を開く", async () => {
    const NEW_ID = "11111111-2222-4333-8444-555555555555";
    const NEW_RETURN_URL = `swimhub://timer-result/${NEW_ID}`;
    saveMeasureRequest(REQUEST);
    saveMeasureRequest({ requestId: NEW_ID, distance: null, returnUrl: NEW_RETURN_URL });
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(CANCEL_ID));
    expect(authHarness.openURL.mock.calls.map((c) => c[0])).toEqual([NEW_RETURN_URL]);
    expect(getMeasureRequest()).toBeNull();
  });

  it("境界: 24 時間を過ぎた依頼では1行を出さない", async () => {
    const T0 = new Date("2026-12-07T09:00:00+09:00").getTime();
    jest.useFakeTimers({ now: T0 });
    saveMeasureRequest(REQUEST);
    jest.setSystemTime(T0 + MEASURE_REQUEST_TTL_MS + 1000);
    await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
  });

  it("境界: SwimHub が開けなくても (openURL 失敗) 依頼は消え、クラッシュしない", async () => {
    authHarness.openURL.mockRejectedValue(new Error("No app to open URL"));
    saveMeasureRequest(REQUEST);
    await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(CANCEL_ID));
    expect(getMeasureRequest()).toBeNull();
    await waitFor(() => expect(screen.queryByTestId(NOTICE_ID)).toBeNull());
  });
});

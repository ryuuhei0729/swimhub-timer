/**
 * QA Phase B: RootLayout の completeAuthDeepLink (app/_layout.tsx, 非 export の内部関数)
 * が token_hash + type クエリを検知して supabase.auth.verifyOtp を呼び出すことを、
 * 実コンポーネントのマウント経由で検証する。
 *
 * completeAuthDeepLink 自体は export されていないため、直接 import してユニットテスト
 * することはできない。RootLayout をマウントし、Linking.getInitialURL が解決した URL を
 * トリガーとして実行される副作用 (supabase.auth.verifyOtp 呼び出し) を観測することで
 * 間接的に検証する (トートロジー回避: token_hash 抽出/type 判定ロジックを
 * テストファイル内で再実装しない)。
 *
 * Sprint Contract: V-04/V-07 相当 (token_hash 優先, code フロー非破壊)。
 * 依存が多いコンポーネントのため、認証状態/フォント/ルーティングはダミーに差し替え、
 * expo-linking と lib/supabase のみ挙動を制御する。
 *
 * 実装ノート: jest.mock のファクトリはモジュールの初回 require 時に評価される。
 * `import RootLayout from "../app/_layout"` は (他の import と同様) ファイル内の
 * どこに書いても先頭へ巻き上げられるため、後方に書いた `const mockX = jest.fn()`
 * より先に評価されてしまい、ファクトリ内で外側の const を参照すると undefined を
 * 捕まえる (典型的な Jest hoisting の罠)。そのため jest.fn() はファクトリの内側で
 * 生成し、実際のモック関数への参照はモック済みモジュールを require して取り出す。
 */
import React from "react";
import { act, render, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import RootLayout from "../app/_layout";
import i18n from "../lib/i18n";
import * as Linking from "expo-linking";
import { supabase } from "../lib/supabase";
import { isPasswordRecoveryPending, setPasswordRecoveryPending } from "../lib/passwordRecovery";

// 起動中の計測の依頼 (MeasureLinkHandler) が見るナビゲーションの状態は、テストごとに変えられる。
let mockRootState: unknown = { routes: [{ name: "(app)", state: { routes: [{ name: "index" }] } }] };
const mockRouter = { replace: jest.fn(), dismissAll: jest.fn(), canDismiss: jest.fn(() => true) };
jest.mock("expo-router", () => ({
  Slot: () => null,
  useRouter: () => mockRouter,
  useSegments: () => [],
  useNavigationContainerRef: () => ({
    isReady: () => true,
    getRootState: () => mockRootState,
  }),
}));

jest.mock("expo-font", () => ({
  loadAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("expo-status-bar", () => ({
  StatusBar: () => null,
}));

jest.mock("@expo-google-fonts/chakra-petch", () => ({
  ChakraPetch_700Bold: "mock-font-asset",
}));

jest.mock("../providers/I18nProvider", () => ({
  I18nProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// 認証状態はテストごとに変えられる (既定は未ログイン)。useAuth は描画時に呼ばれるので、
// ファクトリの評価時点で mockLayoutAuth が未初期化でも問題ない。
type LayoutAuth = { user: { id: string } | null; isAuthenticated: boolean; loading: boolean };
const SIGNED_OUT_LAYOUT_AUTH: LayoutAuth = { user: null, isAuthenticated: false, loading: false };
let mockLayoutAuth: LayoutAuth = SIGNED_OUT_LAYOUT_AUTH;
jest.mock("../contexts/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => mockLayoutAuth,
}));

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      verifyOtp: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      setSession: jest.fn(),
      // F6: ログイン中かは getSession で決める (PM の裁定)。既定は未ログイン
      getSession: jest.fn(),
    },
  },
}));

// expo-linking の実装 (Linking.parse) は内部で expo-constants のマニフェスト情報に
// 依存しており、jest 環境 (Constants.expoConfig 未設定) では例外を投げる。
// completeAuthDeepLink は try/catch で包んでいるため無音で握りつぶされてしまい、
// 検証したい token_hash 分岐に到達できない。ここでは parse だけをクエリ抽出に
// 限定した最小実装に差し替える (本番の queryParams 抽出結果と同じ形を再現するのみで、
// token_hash/type 判定ロジック自体は auth-deep-link 側の実装をそのまま使わせる)。
// getInitialURL が返す URL はテストごとに変えたいので、モジュール変数
// (`__mockInitialUrl`) 越しに差し替える。
jest.mock("expo-linking", () => {
  const state: { url: string | null } = { url: null };
  return {
    parse: jest.fn((url: string) => {
      const query = url.split("?")[1]?.split("#")[0] ?? "";
      const params = new URLSearchParams(query);
      return { queryParams: Object.fromEntries(params.entries()) };
    }),
    getInitialURL: jest.fn(() => Promise.resolve(state.url)),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    __setInitialUrl: (url: string | null) => {
      state.url = url;
    },
  };
});

// jest.mock ファクトリ内で生成した実体を取り出す (上記ノート参照)。
const mockVerifyOtp = supabase!.auth.verifyOtp as jest.Mock;
const mockExchangeCodeForSession = supabase!.auth.exchangeCodeForSession as jest.Mock;
const mockSetSession = supabase!.auth.setSession as jest.Mock;
const mockGetSession = supabase!.auth.getSession as jest.Mock;
const NO_SESSION = { data: { session: null }, error: null };
const A_SESSION = {
  data: { session: { access_token: "current-user-token", user: { id: "current-user" } } },
  error: null,
};
const setInitialUrl = (Linking as unknown as { __setInitialUrl: (url: string | null) => void })
  .__setInitialUrl;

/**
 * 起動中に URL が届いた (Linking の url イベント) ことを再現する。url の購読は認証のリンク用 (RootLayout) と
 * 計測の依頼用 (MeasureLinkHandler) の2つあり、本物の Linking と同じく、購読中 (remove 前) の受け手の全部に同期で渡す。
 * 最初の1つだけを呼ぶと、子の MeasureLinkHandler の方が先に購読するため、認証のリンクが計測側に渡って黙って
 * 無視され、認証側の検証が何も走らないまま通ってしまう。
 */
function deliverUrlEvent(url: string): Promise<unknown> {
  const mock = Linking.addEventListener as jest.Mock;
  const handlers = (mock.mock.calls as [string, (e: { url: string }) => unknown][])
    .map(([eventName, handler], i) => ({
      eventName,
      handler,
      removed: (mock.mock.results[i]?.value as { remove: jest.Mock }).remove.mock.calls.length > 0,
    }))
    .filter(({ eventName, removed }) => eventName === "url" && !removed)
    .map(({ handler }) => handler);
  if (handlers.length === 0) throw new Error("Linking の url イベントの購読が無い");
  return Promise.all(handlers.map((h) => h({ url })));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLayoutAuth = SIGNED_OUT_LAYOUT_AUTH;
  setInitialUrl(null);
  setPasswordRecoveryPending(false);
  mockVerifyOtp.mockResolvedValue({ data: {}, error: null });
  mockExchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
  mockSetSession.mockResolvedValue({ data: {}, error: null });
  mockGetSession.mockResolvedValue(NO_SESSION);
});

describe("RootLayout — completeAuthDeepLink token_hash 分岐", () => {
  it("V-04/V-07: token_hash + type=signup の初期 URL で verifyOtp が呼ばれる", async () => {
    setInitialUrl("swimhubtimer://auth/callback?token_hash=abc123&type=signup");
    render(<RootLayout />);

    await waitFor(() => {
      expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "abc123" });
    });
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
  });

  it("V-07: token_hash と code が両方ある URL では token_hash が優先され exchangeCodeForSession は呼ばれない", async () => {
    setInitialUrl(
      "swimhubtimer://auth/callback?token_hash=abc123&type=signup&code=some-pkce-code",
    );
    render(<RootLayout />);

    await waitFor(() => {
      expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "abc123" });
    });
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("V-04 (既存回帰): token_hash が無く code のみの URL では exchangeCodeForSession が呼ばれる", async () => {
    setInitialUrl("swimhubtimer://auth/callback?code=some-pkce-code");
    render(<RootLayout />);

    await waitFor(() => {
      expect(mockExchangeCodeForSession).toHaveBeenCalledWith("some-pkce-code");
    });
    expect(mockVerifyOtp).not.toHaveBeenCalled();
  });

  it("type=recovery の token_hash URL では verifyOtp が呼ばれ、setPasswordRecoveryPending(true) が先立って呼ばれる", async () => {
    setInitialUrl("swimhubtimer://auth/callback?token_hash=abc123&type=recovery");

    render(<RootLayout />);

    await waitFor(() => {
      expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "abc123" });
    });
    expect(isPasswordRecoveryPending()).toBe(true);
  });

  it("type=recovery の token_hash URL で verifyOtp がエラーを返すと setPasswordRecoveryPending(false) に戻す (誤った次回ログインの reset-password 誘導を防ぐ)", async () => {
    mockVerifyOtp.mockResolvedValue({ data: null, error: { message: "expired" } });
    setInitialUrl("swimhubtimer://auth/callback?token_hash=expired&type=recovery");

    render(<RootLayout />);

    await waitFor(() => {
      expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "expired" });
    });
    await waitFor(() => {
      expect(isPasswordRecoveryPending()).toBe(false);
    });
  });

  it("auth/callback を含まない URL では verifyOtp も exchangeCodeForSession も呼ばれない", async () => {
    setInitialUrl("swimhubtimer://some/other/path");
    render(<RootLayout />);

    // 副作用が無いことを確認するため、他の非同期処理が落ち着くのを少し待つ
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mockVerifyOtp).not.toHaveBeenCalled();
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("境界値: token_hash が空文字の場合は verifyOtp を呼ばず code フローにもフォールバックしない (type だけでは起動しない)", async () => {
    setInitialUrl("swimhubtimer://auth/callback?token_hash=&type=signup");
    render(<RootLayout />);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mockVerifyOtp).not.toHaveBeenCalled();
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });

  // PM 依頼4-2 (C-5 二重処理ガードの穴埋め): claimOAuthCode により、同一 code を含む
  // URL が Linking 経由で2回連続 (Android Custom Tabs の新規 Intent 再配送や、
  // getInitialURL → addEventListener の重複発火を想定) 届いても
  // exchangeCodeForSession は1回しか呼ばれないことを固定する。2回目は
  // claimOAuthCode が false を返すため completeAuthDeepLink は早期 return し、
  // (このテストでは検証しないが) Alert も一切呼ばれない設計になっている。
  it("PM依頼4-2: 同一 code を含む URL を2回連続で流しても exchangeCodeForSession は1回だけ呼ばれる", async () => {
    const url = "swimhubtimer://auth/callback?code=dup-guard-code-001";
    setInitialUrl(url);
    render(<RootLayout />);

    await waitFor(() => {
      expect(mockExchangeCodeForSession).toHaveBeenCalledTimes(1);
    });
    expect(mockExchangeCodeForSession).toHaveBeenCalledWith("dup-guard-code-001");

    // 2回目の到着 (Linking の 'url' イベント経由。既に claim 済みの同一 code)。
    mockExchangeCodeForSession.mockClear();
    await deliverUrlEvent(url);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // 2回目は claimOAuthCode が false を返すため、再交換もエラー表示も発生しない
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
  });
});

// timer-handoff Contract B4 / 条件 33: `swimhubtimer://measure` はルートの Linking ハンドラ
// (completeAuthDeepLink と同じ場所) で受け、検証して MMKV の要求ストアに保存する。ログイン状態に
// 関係なく保存するので、未ログイン・ゲストでもパラメータが失われない。
// 実装前でも既存のテストが落ちないよう、新しいストアはこの describe の中でだけ読み込む。
describe("RootLayout — swimhubtimer://measure の受信 (条件 33)", () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const measureStore = () =>
    require("../stores/measure-request-store") as typeof import("../stores/measure-request-store");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
  const RETURN_URL = `swimhub://timer-result/${REQUEST_ID}`;
  const MEASURE_URL = `swimhubtimer://measure?requestId=${REQUEST_ID}&distance=100&returnUrl=${encodeURIComponent(RETURN_URL)}`;
  const EXPECTED = { requestId: REQUEST_ID, distance: 100, returnUrl: RETURN_URL };

  beforeEach(() => measureStore().clearMeasureRequest());

  it("トラック1 成功条件 6: 未ログイン: 起動時の URL (cold start) の要求を保存する (get-started へ送られても失われない)", async () => {
    setInitialUrl(MEASURE_URL);
    await render(<RootLayout />);
    await waitFor(() => expect(measureStore().getMeasureRequest()).toEqual(EXPECTED));
  });

  it("ログイン済み: 起動時の URL (cold start) の要求を保存する", async () => {
    mockLayoutAuth = { user: { id: "user-1" }, isAuthenticated: true, loading: false };
    setInitialUrl(MEASURE_URL);
    await render(<RootLayout />);
    await waitFor(() => expect(measureStore().getMeasureRequest()).toEqual(EXPECTED));
  });

  const EDITING_STATE = {
    routes: [{ name: "(app)", state: { routes: [{ name: "index" }, { name: "editor" }] } }],
  };
  const HOME_STATE = { routes: [{ name: "(app)", state: { routes: [{ name: "index" }] } }] };

  beforeEach(() => {
    mockRootState = HOME_STATE;
  });

  it("起動中に届いた URL (url イベント) の要求を保存する", async () => {
    mockLayoutAuth = { user: { id: "user-1" }, isAuthenticated: true, loading: false };
    await render(<RootLayout />);
    await deliverUrlEvent(MEASURE_URL);
    await waitFor(() => expect(measureStore().getMeasureRequest()).toEqual(EXPECTED));
    expect(mockRouter.dismissAll).toHaveBeenCalledTimes(1);
  });

  describe("編集中に届いた依頼", () => {
    let alertSpy: jest.SpyInstance;
    beforeEach(() => {
      mockLayoutAuth = { user: { id: "user-1" }, isAuthenticated: true, loading: false };
      mockRootState = EDITING_STATE;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Alert } = require("react-native") as typeof import("react-native");
      alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    });
    afterEach(() => alertSpy.mockRestore());

    type AlertButtons = { text?: string; onPress?: () => void; style?: string }[];
    const pressAlertButton = (style: "cancel" | "destructive") => {
      const buttons = alertSpy.mock.calls[0]?.[2] as AlertButtons;
      buttons.find((b) => b.style === style)!.onPress!();
    };

    it("確認を出し、答えるまでは保存も遷移もしない", async () => {
      await render(<RootLayout />);
      await deliverUrlEvent(MEASURE_URL);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const i18n = (require("../lib/i18n") as typeof import("../lib/i18n")).default;
      expect(alertSpy.mock.calls[0]?.[0]).toBe(i18n.t("handoff.replaceEditingTitle"));
      expect(measureStore().getMeasureRequest()).toBeNull();
      expect(mockRouter.dismissAll).not.toHaveBeenCalled();
    });

    it("「閉じて始める」でホームまで戻し、要求を保存する", async () => {
      await render(<RootLayout />);
      await deliverUrlEvent(MEASURE_URL);
      pressAlertButton("destructive");

      expect(mockRouter.dismissAll).toHaveBeenCalledTimes(1);
      expect(measureStore().getMeasureRequest()).toEqual(EXPECTED);
    });

    it("閉じたあと、編集の画面が無くなってから編集の状態を消す", async () => {
      jest.useFakeTimers();
      try {
        const { useEditorStore } = jest.requireActual<typeof import("../stores/editor-store")>(
          "../stores/editor-store",
        );
        useEditorStore.setState({ videoUri: "file:///old.mp4", startTime: 3 });
        await render(<RootLayout />);
        await deliverUrlEvent(MEASURE_URL);
        pressAlertButton("destructive");

        // 閉じるアニメーションの間はまだ消さない
        expect(useEditorStore.getState().videoUri).toBe("file:///old.mp4");
        mockRootState = HOME_STATE;
        jest.advanceTimersByTime(1000);
        expect(useEditorStore.getState().videoUri).toBeNull();
        expect(useEditorStore.getState().startTime).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it("閉じるまでの間に新しい編集が始まっていたら、その状態は消さない", async () => {
      jest.useFakeTimers();
      try {
        const { useEditorStore } = jest.requireActual<typeof import("../stores/editor-store")>(
          "../stores/editor-store",
        );
        await render(<RootLayout />);
        await deliverUrlEvent(MEASURE_URL);
        pressAlertButton("destructive");

        // 新しい編集が始まった (editor がまた開いている)
        useEditorStore.setState({ videoUri: "file:///new.mp4" });
        mockRootState = EDITING_STATE;
        jest.advanceTimersByTime(1000);
        expect(useEditorStore.getState().videoUri).toBe("file:///new.mp4");
      } finally {
        jest.useRealTimers();
      }
    });

    it("キャンセルなら編集を続け、要求は保存しない", async () => {
      await render(<RootLayout />);
      await deliverUrlEvent(MEASURE_URL);
      pressAlertButton("cancel");

      expect(mockRouter.dismissAll).not.toHaveBeenCalled();
      expect(measureStore().getMeasureRequest()).toBeNull();
    });
  });

  it("returnUrl が一致しない要求は保存しない", async () => {
    setInitialUrl(
      `swimhubtimer://measure?requestId=${REQUEST_ID}&returnUrl=${encodeURIComponent("swimhub://auth/callback?code=x")}`,
    );
    await render(<RootLayout />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(measureStore().getMeasureRequest()).toBeNull();
  });

  it("measure の URL では認証の処理 (verifyOtp / exchangeCodeForSession / setSession) を呼ばない", async () => {
    setInitialUrl(MEASURE_URL);
    await render(<RootLayout />);
    await waitFor(() => expect(measureStore().getMeasureRequest()).toEqual(EXPECTED));
    expect(mockVerifyOtp).not.toHaveBeenCalled();
    expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Sprint Contract (2026-12-11 セキュリティ修正) F6 — リンクでアカウントが切り替わらない (timer)。
// PM の裁定 D4: ログイン中に token_hash のリンクが来たら verifyOtp を呼ばずに断る (リンクは使われずに残る)。
//   切り替えの確認ダイアログは作らない。#access_token を setSession する経路は削除。?code (PKCE) は不変。
// 「F6 のログイン中の判定」: await supabase.auth.getSession() で決める (React state で決めない)。
//   timer の処理は AuthProvider の外にあるため。下の「state と getSession が食い違う」テストで確かめる。
// Alert の文言は本物の i18n (lib/i18n) から引く。キーがあることも i18n.exists で確かめる
// (キーが無いと i18next はキー文字列を返し、偽の一致になるため)。
// ---------------------------------------------------------------------------
describe("F6 RootLayout — completeAuthDeepLink とログイン中のリンク", () => {
  const ALREADY_TITLE = "auth.deepLinkAlreadyLoggedIn.title";
  const ALREADY_MESSAGE = "auth.deepLinkAlreadyLoggedIn.message";
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    alertSpy.mockRestore();
  });

  /** 「ログイン中です」の Alert が出た回数 (タイトルと本文を本物の訳で照合する) */
  function alreadyLoggedInAlerts(): number {
    return alertSpy.mock.calls.filter(
      (c) => c[0] === i18n.t(ALREADY_TITLE) && c[1] === i18n.t(ALREADY_MESSAGE),
    ).length;
  }

  /** 非同期の処理が落ち着くのを待つ (呼ばれないことを確かめる前に使う) */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  describe("F6-1 ログイン中 (getSession にセッションあり) の token_hash リンクは断る", () => {
    it("i18n に auth.deepLinkAlreadyLoggedIn.{title,message} がある", () => {
      expect(i18n.exists(ALREADY_TITLE)).toBe(true);
      expect(i18n.exists(ALREADY_MESSAGE)).toBe(true);
    });

    it.each(["magiclink", "signup", "recovery", "email_change", "email"])(
      "起動時の URL (type=%s): verifyOtp を呼ばず、「ログイン中です」の Alert を1回出す",
      async (type) => {
        mockGetSession.mockResolvedValue(A_SESSION);
        setInitialUrl(`swimhubtimer://auth/callback?token_hash=attacker-hash&type=${type}`);
        render(<RootLayout />);

        await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
        await settle();
        expect(mockVerifyOtp).not.toHaveBeenCalled();
        expect(alertSpy).toHaveBeenCalledTimes(1);
      },
    );

    it("起動中に届いた URL (url イベント) でも verifyOtp を呼ばず Alert を出す", async () => {
      mockGetSession.mockResolvedValue(A_SESSION);
      render(<RootLayout />);
      await settle();

      await deliverUrlEvent("swimhubtimer://auth/callback?token_hash=attacker-hash&type=magiclink");

      await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
      expect(mockVerifyOtp).not.toHaveBeenCalled();
    });

    it("type=recovery を断ったときは、パスワード再設定の保留フラグを立てない (次の画面遷移を乗っ取らない)", async () => {
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl("swimhubtimer://auth/callback?token_hash=attacker-hash&type=recovery");
      render(<RootLayout />);

      await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
      expect(isPasswordRecoveryPending()).toBe(false);
    });

    it("断ったリンクは処理済みとして記録しない: ログアウト後に同じリンクを開き直すと verifyOtp する", async () => {
      const url = "swimhubtimer://auth/callback?token_hash=reopen-hash&type=signup";
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl(url);
      render(<RootLayout />);
      await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
      expect(mockVerifyOtp).not.toHaveBeenCalled();

      // ログアウトした後に、同じリンクをもう一度開く
      mockGetSession.mockResolvedValue(NO_SESSION);
      await deliverUrlEvent(url);

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(1));
      expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "reopen-hash" });
    });

    // v2 の裁定: getSession がエラーのときはログイン中とみなして断る (verifyOtp を呼ばない)
    it.each([
      ["エラーを返す", () => mockGetSession.mockResolvedValue({ data: { session: null }, error: { message: "storage read failed" } })],
      ["例外を投げる", () => mockGetSession.mockRejectedValue(new Error("storage read failed"))],
    ])("getSession が%sときはログイン中とみなし、verifyOtp を呼ばずに断る", async (_label, arrange) => {
      arrange();
      setInitialUrl("swimhubtimer://auth/callback?token_hash=any-hash&type=recovery");
      render(<RootLayout />);

      await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
      await settle();
      expect(mockVerifyOtp).not.toHaveBeenCalled();
      expect(isPasswordRecoveryPending()).toBe(false);
    });

    it("React の state が未ログインでも、getSession にセッションがあれば断る (コールドスタートで state より先に走る)", async () => {
      mockLayoutAuth = SIGNED_OUT_LAYOUT_AUTH;
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl("swimhubtimer://auth/callback?token_hash=attacker-hash&type=magiclink");
      render(<RootLayout />);

      await waitFor(() => expect(alreadyLoggedInAlerts()).toBe(1));
      expect(mockVerifyOtp).not.toHaveBeenCalled();
    });
  });

  // Sprint Contract v3 の差し戻し R1: 処理中の印は await (getSession) より前に同期で付け、ログイン中で断るときだけ外す。
  // 印が無いと、getInitialURL と url イベントの両方から同じリンクが届いたとき verifyOtp が2回走り、
  // 2回目は使用済みのトークンで失敗して「処理に失敗」の Alert まで出る (F6-5 の Alert が入ったので目に見える)。
  describe("R1 同じ token_hash のリンクが同時に2回届いても verifyOtp は1回", () => {
    const URL_SIGNUP = "swimhubtimer://auth/callback?token_hash=concurrent-hash&type=signup";

    /** 本物の Supabase と同じく、同じ token_hash の2回目は使用済みとして失敗する */
    function verifyOtpConsumesToken() {
      const used = new Set<string>();
      mockVerifyOtp.mockImplementation(async ({ token_hash }: { token_hash: string }) => {
        if (used.has(token_hash)) {
          return { data: null, error: { message: "Token has expired or is invalid", code: "otp_expired" } };
        }
        used.add(token_hash);
        return { data: {}, error: null };
      });
    }

    it("未ログイン: getSession の判定待ちの間に url イベントからも同じリンクが届いても、verifyOtp は1回で、失敗の Alert も出ない", async () => {
      let releaseSession: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseSession = resolve;
      });
      mockGetSession.mockImplementation(async () => {
        await gate;
        return NO_SESSION;
      });
      verifyOtpConsumesToken();
      setInitialUrl(URL_SIGNUP);
      await render(<RootLayout />);
      // 1本目 (getInitialURL) が getSession の判定待ちに入ってから、2本目 (url イベント) を届ける
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      await act(async () => {
        void deliverUrlEvent(URL_SIGNUP);
      });
      await act(async () => {
        releaseSession();
      });

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalled());
      await settle();
      expect(mockVerifyOtp).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // v3: 印は「ログイン中で断るときだけ外す」。verifyOtp の後に外すと、1本目が終わってから届いた2本目が
    // 使用済みのトークンで失敗し、確認できたのに「処理に失敗」の Alert が出る
    it("未ログイン: 1本目の処理が終わった後に同じリンクが届いても verifyOtp は1回で、失敗の Alert も出ない", async () => {
      verifyOtpConsumesToken();
      setInitialUrl(URL_SIGNUP);
      await render(<RootLayout />);
      await act(async () => {
        void deliverUrlEvent(URL_SIGNUP);
      });

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalled());
      await settle();
      expect(mockVerifyOtp).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it("type=recovery: 1本目の処理が終わった後に同じリンクが届いても verifyOtp は1回で、保留フラグは立ったまま (2本目の失敗で下ろされない)", async () => {
      const url = "swimhubtimer://auth/callback?token_hash=concurrent-recovery&type=recovery";
      verifyOtpConsumesToken();
      setInitialUrl(url);
      await render(<RootLayout />);
      await act(async () => {
        void deliverUrlEvent(url);
      });

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalled());
      await settle();
      expect(mockVerifyOtp).toHaveBeenCalledTimes(1);
      expect(isPasswordRecoveryPending()).toBe(true);
    });

    // 印は「成功したら残し、ログイン中で断ったとき・verifyOtp が失敗したときは外す」(_layout.tsx)。
    // 失敗で外さないと、通信エラーなどで失敗したリンクをアプリの再起動まで開き直せない
    it.each([
      ["エラーを返した", () => mockVerifyOtp.mockResolvedValueOnce({ data: null, error: { message: "Network request failed" } })],
      ["例外を投げた", () => mockVerifyOtp.mockRejectedValueOnce(new TypeError("Network request failed"))],
    ])("verifyOtp が%sリンクは、同じリンクを開き直すともう一度 verifyOtp する", async (_label, failOnce) => {
      failOnce();
      mockVerifyOtp.mockResolvedValueOnce({ data: {}, error: null });
      setInitialUrl(URL_SIGNUP);
      await render(<RootLayout />);
      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(1));
      // 1回目は失敗の Alert が出る
      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));

      // 同じリンクを開き直す
      await act(async () => {
        await deliverUrlEvent(URL_SIGNUP);
      });

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(2));
      expect(mockVerifyOtp).toHaveBeenLastCalledWith({ type: "signup", token_hash: "concurrent-hash" });
      await settle();
      expect(alertSpy).toHaveBeenCalledTimes(1);
    });

    it("別の token_hash のリンクは、それぞれ verifyOtp する (印はリンクごと)", async () => {
      verifyOtpConsumesToken();
      setInitialUrl("swimhubtimer://auth/callback?token_hash=hash-a&type=signup");
      await render(<RootLayout />);
      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(1));
      await act(async () => {
        void deliverUrlEvent("swimhubtimer://auth/callback?token_hash=hash-b&type=signup");
      });

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(2));
      expect(mockVerifyOtp.mock.calls.map((c) => (c[0] as { token_hash: string }).token_hash)).toEqual([
        "hash-a",
        "hash-b",
      ]);
    });
  });

  describe("F6-2 未ログインなら従来どおり verifyOtp する", () => {
    it.each(["signup", "recovery", "email_change"])("type=%s は verifyOtp を呼び、「ログイン中です」は出さない", async (type) => {
      setInitialUrl(`swimhubtimer://auth/callback?token_hash=own-hash&type=${type}`);
      render(<RootLayout />);

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledWith({ type, token_hash: "own-hash" }));
      expect(alreadyLoggedInAlerts()).toBe(0);
    });

    it("React の state がログイン中でも、getSession が空なら verifyOtp する (state で決めない)", async () => {
      mockLayoutAuth = { user: { id: "stale-user" }, isAuthenticated: true, loading: false };
      mockGetSession.mockResolvedValue(NO_SESSION);
      setInitialUrl("swimhubtimer://auth/callback?token_hash=own-hash&type=signup");
      render(<RootLayout />);

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "own-hash" }));
      expect(alreadyLoggedInAlerts()).toBe(0);
    });

    it("パスワード再設定 (type=recovery) は従来どおり保留フラグを立ててから verifyOtp する", async () => {
      let pendingWhenVerified: boolean | null = null;
      mockVerifyOtp.mockImplementation(async () => {
        pendingWhenVerified = isPasswordRecoveryPending();
        return { data: {}, error: null };
      });
      setInitialUrl("swimhubtimer://auth/callback?token_hash=own-hash&type=recovery");
      render(<RootLayout />);

      await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledTimes(1));
      expect(pendingWhenVerified).toBe(true);
    });
  });

  describe("F6-3 #access_token のリンクでは setSession しない", () => {
    const FRAGMENT_URLS = [
      ["フラグメントのトークン", "swimhubtimer://auth/callback#access_token=attacker-at&refresh_token=attacker-rt&type=magiclink"],
      ["recovery のフラグメント", "swimhubtimer://auth/callback#access_token=attacker-at&refresh_token=attacker-rt&type=recovery"],
      ["?type=recovery とフラグメント", "swimhubtimer://auth/callback?type=recovery#access_token=attacker-at&refresh_token=attacker-rt"],
    ] as const;

    it.each(FRAGMENT_URLS)("未ログイン・%s: setSession を呼ばない", async (_label, url) => {
      setInitialUrl(url);
      render(<RootLayout />);
      await settle();

      expect(mockSetSession).not.toHaveBeenCalled();
      expect(isPasswordRecoveryPending()).toBe(false);
    });

    it.each(FRAGMENT_URLS)("ログイン中・%s: setSession を呼ばない", async (_label, url) => {
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl(url);
      render(<RootLayout />);
      await settle();

      expect(mockSetSession).not.toHaveBeenCalled();
    });

    it("起動中に届いた URL (url イベント) でも setSession を呼ばない", async () => {
      render(<RootLayout />);
      await settle();
      await deliverUrlEvent(FRAGMENT_URLS[0][1]);
      await settle();

      expect(mockSetSession).not.toHaveBeenCalled();
    });
  });

  describe("F6-4 ?code (PKCE) と計測要求の deep link は不変", () => {
    it("ログイン中でも ?code は従来どおり exchangeCodeForSession し、「ログイン中です」は出さない", async () => {
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl("swimhubtimer://auth/callback?code=f6-pkce-code-001");
      render(<RootLayout />);

      await waitFor(() => expect(mockExchangeCodeForSession).toHaveBeenCalledWith("f6-pkce-code-001"));
      expect(alreadyLoggedInAlerts()).toBe(0);
      expect(mockVerifyOtp).not.toHaveBeenCalled();
    });

    it("ログイン中でも計測要求 (swimhubtimer://measure) は保存し、認証の処理も Alert もしない", async () => {
      /* eslint-disable @typescript-eslint/no-require-imports */
      const store = require("../stores/measure-request-store") as typeof import("../stores/measure-request-store");
      /* eslint-enable @typescript-eslint/no-require-imports */
      store.clearMeasureRequest();
      const requestId = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
      const returnUrl = `swimhub://timer-result/${requestId}`;
      mockGetSession.mockResolvedValue(A_SESSION);
      setInitialUrl(
        `swimhubtimer://measure?requestId=${requestId}&distance=100&returnUrl=${encodeURIComponent(returnUrl)}`,
      );
      render(<RootLayout />);

      await waitFor(() => expect(store.getMeasureRequest()).toEqual({ requestId, distance: 100, returnUrl }));
      await settle();
      expect(mockVerifyOtp).not.toHaveBeenCalled();
      expect(mockSetSession).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
    });
  });

  describe("F6-5 (v2) 失敗の Alert の本文は auth.errors.deepLinkFailed、#error=… も失敗として知らせる", () => {
    const FAILED = "auth.errors.deepLinkFailed";
    /** 本文が「認証リンクの処理に失敗」の Alert が出た回数 */
    const failedAlerts = () => alertSpy.mock.calls.filter((c) => c[1] === i18n.t(FAILED)).length;

    it("i18n に auth.errors.deepLinkFailed がある", () => {
      expect(i18n.exists(FAILED)).toBe(true);
    });

    it("verifyOtp がエラーを返したときの Alert の本文は deepLinkFailed", async () => {
      mockVerifyOtp.mockResolvedValue({ data: null, error: { message: "Email link is invalid or has expired" } });
      setInitialUrl("swimhubtimer://auth/callback?token_hash=expired-hash&type=signup");
      render(<RootLayout />);

      await waitFor(() => expect(failedAlerts()).toBe(1));
      expect(alertSpy).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["起動時の URL", true],
      ["起動中に届いた URL", false],
    ])("%s: #error=… (期限切れ) は deepLinkFailed の Alert を1回出し、セッションには触れない", async (_label, coldStart) => {
      const url =
        "swimhubtimer://auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
      if (coldStart) setInitialUrl(url);
      render(<RootLayout />);
      if (!coldStart) {
        await settle();
        await deliverUrlEvent(url);
      }

      await waitFor(() => expect(failedAlerts()).toBe(1));
      await settle();
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(mockSetSession).not.toHaveBeenCalled();
      expect(mockVerifyOtp).not.toHaveBeenCalled();
      expect(mockExchangeCodeForSession).not.toHaveBeenCalled();
    });

    it("type=recovery の #error=… では、パスワード再設定の保留フラグを立てない", async () => {
      setInitialUrl("swimhubtimer://auth/callback?type=recovery#error=access_denied&error_code=otp_expired");
      render(<RootLayout />);

      await waitFor(() => expect(failedAlerts()).toBe(1));
      expect(isPasswordRecoveryPending()).toBe(false);
    });

    it("エラーもトークンも無い auth/callback では Alert を出さない", async () => {
      setInitialUrl("swimhubtimer://auth/callback");
      render(<RootLayout />);
      await settle();

      expect(alertSpy).not.toHaveBeenCalled();
    });
  });

  describe("F6-5 未ログインでリンクの処理に失敗したら Alert を出す (今は無言)", () => {
    it("起動時の URL: verifyOtp がエラーを返したら Alert を1回出す (「ログイン中です」ではない)", async () => {
      mockVerifyOtp.mockResolvedValue({ data: null, error: { message: "Email link is invalid or has expired", code: "otp_expired" } });
      setInitialUrl("swimhubtimer://auth/callback?token_hash=expired-hash&type=signup");
      render(<RootLayout />);

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      expect(alreadyLoggedInAlerts()).toBe(0);
      const [title, message] = alertSpy.mock.calls[0] as [unknown, unknown];
      expect(typeof title).toBe("string");
      expect(typeof message).toBe("string");
      expect((message as string).trim()).not.toBe("");
    });

    it("起動中に届いた URL: verifyOtp がエラーを返しても Alert を1回出す", async () => {
      mockVerifyOtp.mockResolvedValue({ data: null, error: { message: "Token has expired or is invalid" } });
      render(<RootLayout />);
      await settle();
      await deliverUrlEvent("swimhubtimer://auth/callback?token_hash=expired-hash&type=recovery");

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      expect(alreadyLoggedInAlerts()).toBe(0);
      // 失敗した recovery の保留フラグは従来どおり下ろす
      expect(isPasswordRecoveryPending()).toBe(false);
    });

    it("verifyOtp が例外を投げても Alert を1回出す", async () => {
      mockVerifyOtp.mockRejectedValue(new TypeError("Network request failed"));
      setInitialUrl("swimhubtimer://auth/callback?token_hash=any-hash&type=signup");
      render(<RootLayout />);

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      expect(alreadyLoggedInAlerts()).toBe(0);
    });
  });
});

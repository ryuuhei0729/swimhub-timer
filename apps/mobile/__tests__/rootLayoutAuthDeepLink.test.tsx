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
import { render, waitFor } from "@testing-library/react-native";
import RootLayout from "../app/_layout";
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
const setInitialUrl = (Linking as unknown as { __setInitialUrl: (url: string | null) => void })
  .__setInitialUrl;

beforeEach(() => {
  jest.clearAllMocks();
  mockLayoutAuth = SIGNED_OUT_LAYOUT_AUTH;
  setInitialUrl(null);
  setPasswordRecoveryPending(false);
  mockVerifyOtp.mockResolvedValue({ data: {}, error: null });
  mockExchangeCodeForSession.mockResolvedValue({ data: {}, error: null });
  mockSetSession.mockResolvedValue({ data: {}, error: null });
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
    const listenerCalls = (Linking.addEventListener as jest.Mock).mock.calls as [
      string,
      (e: { url: string }) => void,
    ][];
    const urlHandler = listenerCalls.find(([eventName]) => eventName === "url")?.[1];
    expect(urlHandler).toBeDefined();

    mockExchangeCodeForSession.mockClear();
    await urlHandler!({ url });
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

  // url イベントの購読は認証のリンク用と計測の依頼用の2つあるので、届いた URL を全部に渡す
  const deliverWarmUrl = async (url: string) => {
    const listenerCalls = (Linking.addEventListener as jest.Mock).mock.calls as [
      string,
      (e: { url: string }) => void,
    ][];
    const handlers = listenerCalls.filter(([eventName]) => eventName === "url").map(([, h]) => h);
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) await h({ url });
  };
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
    await deliverWarmUrl(MEASURE_URL);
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
      await deliverWarmUrl(MEASURE_URL);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const i18n = (require("../lib/i18n") as typeof import("../lib/i18n")).default;
      expect(alertSpy.mock.calls[0]?.[0]).toBe(i18n.t("handoff.replaceEditingTitle"));
      expect(measureStore().getMeasureRequest()).toBeNull();
      expect(mockRouter.dismissAll).not.toHaveBeenCalled();
    });

    it("「閉じて始める」でホームまで戻し、要求を保存する", async () => {
      await render(<RootLayout />);
      await deliverWarmUrl(MEASURE_URL);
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
        await deliverWarmUrl(MEASURE_URL);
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
        await deliverWarmUrl(MEASURE_URL);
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
      await deliverWarmUrl(MEASURE_URL);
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

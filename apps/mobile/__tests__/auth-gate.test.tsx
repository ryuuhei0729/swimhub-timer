/**
 * AuthGate (app/_layout.tsx の内部コンポーネント) — トラック1 (ゲスト廃止) Sprint Contract。
 *   成功条件 1: 未ログインで起動すると get-started に出る
 *   成功条件 3: ログインせずに (app) の画面に入れない。(auth) の中 (ログイン・登録画面) は自由に移れる
 *               (この describe の「未ログイン」のテストは、AuthGate の未ログイン分岐を壊すと赤くなることを
 *               ミューテーションで実証する対象。手順は QA の Verification Checklist)
 *   成功条件 11: パスワード再設定のリカバリーガードに回帰が無い
 *   境界ケース: ログイン中にセッションが切れる (書き出し画面・結果画面) → get-started、再ログイン後はホーム
 *               (書き出し済み動画への復帰 = exportedVideoPath は廃止。書き出し画面へは push しない)
 *
 * RootLayout を描画し、認証状態と現在のルート (useSegments) を切り替えて AuthGate の動きを見る。
 * 認証状態はゲスト廃止後の AuthContext の形 (guestMode を持たない) で渡す。
 */

import React from "react";
import { act, render } from "@testing-library/react-native";
import RootLayout from "../app/_layout";
import { setPasswordRecoveryPending } from "../lib/passwordRecovery";

const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn() };
const mockNav = { segments: ["(app)"] as string[] };
type GateAuth = {
  user: { id: string } | null;
  isAuthenticated: boolean;
  loading: boolean;
};
const SIGNED_OUT: GateAuth = { user: null, isAuthenticated: false, loading: false };
const SIGNED_IN: GateAuth = { user: { id: "user-1" }, isAuthenticated: true, loading: false };
const LOADING: GateAuth = { user: null, isAuthenticated: false, loading: true };
let mockGateAuth: GateAuth = SIGNED_OUT;
const mockGateListeners = new Set<() => void>();

jest.mock("expo-router", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  return {
    Slot: () => null,
    useNavigationContainerRef: () => ({ isReady: () => false, getRootState: () => undefined }),
    useRouter: () => mockRouter,
    useSegments: () =>
      ReactActual.useSyncExternalStore(
        (l: () => void) => {
          mockGateListeners.add(l);
          return () => {
            mockGateListeners.delete(l);
          };
        },
        () => mockNav.segments,
      ),
  };
});
jest.mock("../contexts/AuthProvider", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  return {
    AuthProvider: ({ children }: { children: React.ReactNode }) => children,
    useAuth: () =>
      ReactActual.useSyncExternalStore(
        (l: () => void) => {
          mockGateListeners.add(l);
          return () => {
            mockGateListeners.delete(l);
          };
        },
        () => mockGateAuth,
      ),
  };
});
jest.mock("expo-font", () => ({ loadAsync: jest.fn().mockResolvedValue(undefined) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@expo-google-fonts/chakra-petch", () => ({ ChakraPetch_700Bold: "mock-font" }));
jest.mock("../providers/I18nProvider", () => ({
  I18nProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("../lib/ads/ads-sdk", () => ({ ensureAdsReady: jest.fn() }));
jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      verifyOtp: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      setSession: jest.fn(),
      // F6 でリンクの処理の前に getSession でログイン中かを見るようになる。未ログインを返す
      getSession: jest.fn(async () => ({ data: { session: null }, error: null })),
    },
  },
}));
jest.mock("expo-linking", () => ({
  parse: jest.fn(() => ({ queryParams: {} })),
  getInitialURL: jest.fn(() => Promise.resolve(null)),
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
}));
// 書き出し済みの動画ファイルは実在する (以前の「書き出し画面へ戻す」処理が残っていれば発火する条件)
jest.mock("expo-file-system", () => ({
  File: class MockFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return true;
    }
  },
}));

async function go(segments: string[]) {
  await act(async () => {
    mockNav.segments = segments;
    mockGateListeners.forEach((l) => l());
  });
}
async function setAuth(next: GateAuth) {
  await act(async () => {
    mockGateAuth = next;
    mockGateListeners.forEach((l) => l());
  });
}

function replaced(): string[] {
  return mockRouter.replace.mock.calls.map((c) => c[0] as string);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGateAuth = SIGNED_OUT;
  mockNav.segments = ["(app)"];
  setPasswordRecoveryPending(false);
});

describe("成功条件 1・3: 未ログインでは (app) に入れない", () => {
  it("未ログインで起動すると (ホーム (app) に居ても) get-started へ replace する", async () => {
    await render(<RootLayout />);
    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });

  it.each([
    ["書き出し画面", ["(app)", "export"]],
    ["エディタ", ["(app)", "editor"]],
    ["計測", ["(app)", "measure"]],
    ["paywall", ["(app)", "paywall"]],
    ["アカウント", ["(app)", "account"]],
  ])("未ログインで %s を開いても get-started へ replace する", async (_label, segments) => {
    mockNav.segments = segments;
    await render(<RootLayout />);
    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });

  it("未ログインで (auth) の中 (get-started → login-method → email-login) を移っても押し戻さない", async () => {
    mockNav.segments = ["(auth)", "get-started"];
    await render(<RootLayout />);
    await go(["(auth)", "login-method"]);
    await go(["(auth)", "email-login"]);
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("認証状態の読み込み中は何もしない (読み込みが終わって未ログインなら get-started へ)", async () => {
    mockGateAuth = LOADING;
    await render(<RootLayout />);
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await setAuth(SIGNED_OUT);
    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });
});

describe("成功条件 3: 一度 get-started へ送った後も、未ログインのまま (app) に入るたびに押し戻す", () => {
  // Reviewer High (Phase 5): 起動時の1回だけ押し戻し、その後 (app) に移っても素通しだった。
  // 経路: 未ログインで get-started を表示中に swimhubtimer://measure (warm start) が届く →
  // expo-router が (app)/measure → <Redirect href="/(app)" /> でホーム → ログインの入口が無いまま居続ける。
  async function onGetStartedAfterLaunch() {
    await render(<RootLayout />); // (app) で起動 → get-started へ replace
    await go(["(auth)", "get-started"]);
    mockRouter.replace.mockClear();
  }

  it("get-started 表示中に measure の deep link で (app)/measure → (app) と移ったら、どちらでも get-started へ replace する", async () => {
    await onGetStartedAfterLaunch();

    await go(["(app)", "measure"]);
    expect(replaced()).toEqual(["/(auth)/get-started"]);

    await go(["(auth)", "get-started"]);
    await go(["(app)"]);
    expect(replaced()).toEqual(["/(auth)/get-started", "/(auth)/get-started"]);
  });

  it.each([
    ["ホーム", ["(app)"]],
    ["計測", ["(app)", "measure"]],
    ["アカウント", ["(app)", "account"]],
    ["書き出し画面", ["(app)", "export"]],
  ])("get-started から (auth) を経ずに %s へ移っても get-started へ replace する", async (_label, segments) => {
    await onGetStartedAfterLaunch();
    await go(segments);
    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });

  it("get-started に戻されずに (app) の中を続けて移った場合も、移るたびに get-started へ replace する", async () => {
    await onGetStartedAfterLaunch();
    await go(["(app)", "measure"]);
    await go(["(app)"]);
    await go(["(app)", "account"]);
    expect(replaced()).toEqual([
      "/(auth)/get-started",
      "/(auth)/get-started",
      "/(auth)/get-started",
    ]);
  });

  it("ログアウト後 (account の replace(\"/(app)\") でホームへ) も未ログインのまま (app) に残らない", async () => {
    mockGateAuth = SIGNED_IN;
    mockNav.segments = ["(app)", "account"];
    await render(<RootLayout />);

    await setAuth(SIGNED_OUT);
    expect(replaced()).toEqual(["/(auth)/get-started"]);
    await go(["(auth)", "get-started"]);
    // account.tsx がログアウト成功後に router.replace("/(app)") した結果、ホームへ移る
    await go(["(app)"]);

    expect(replaced()).toEqual(["/(auth)/get-started", "/(auth)/get-started"]);
  });

  it("未ログインで (auth) の中を移る間は何度移っても押し戻さない (上の修正で過剰に押し戻さない)", async () => {
    await onGetStartedAfterLaunch();
    await go(["(auth)", "login-method"]);
    await go(["(auth)", "email-login"]);
    await go(["(auth)", "get-started"]);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("ログイン済みで (app) の中を移る間は押し戻さない", async () => {
    mockGateAuth = SIGNED_IN;
    await render(<RootLayout />);
    await go(["(app)", "measure"]);
    await go(["(app)"]);
    await go(["(app)", "account"]);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("成功条件 2: ログインに成功したらホームへ", () => {
  it("login-method でログインに成功すると /(app) へ replace し、他の画面は push しない", async () => {
    mockNav.segments = ["(auth)", "login-method"];
    await render(<RootLayout />);
    await setAuth(SIGNED_IN);

    expect(replaced()).toEqual(["/(app)"]);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("ログイン済みで起動して (app) に居るときはリダイレクトしない", async () => {
    mockGateAuth = SIGNED_IN;
    await render(<RootLayout />);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("境界ケース: ログイン中にセッションが切れる", () => {
  it.each([
    ["書き出し画面", ["(app)", "export"]],
    ["エディタ (結果)", ["(app)", "editor"]],
  ])("%s でセッションが切れたら get-started へ replace する", async (_label, segments) => {
    mockGateAuth = SIGNED_IN;
    mockNav.segments = segments;
    await render(<RootLayout />);
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await setAuth(SIGNED_OUT);

    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });

  it("書き出し画面でセッションが切れて再ログインしたらホームへ戻し、書き出し画面へは push しない (exportedVideoPath の廃止)", async () => {
    mockGateAuth = SIGNED_IN;
    mockNav.segments = ["(app)", "export"];
    await render(<RootLayout />);

    await setAuth(SIGNED_OUT);
    await go(["(auth)", "get-started"]);
    await go(["(auth)", "login-method"]);
    await setAuth(SIGNED_IN);

    expect(replaced()).toEqual(["/(auth)/get-started", "/(app)"]);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe("境界ケース: セッションが一瞬切れてすぐ戻る (認証状態の揺れ)", () => {
  // Reviewer 再レビュー (Low): (app) で user が一瞬 null → 未ログインの常時ガードが get-started へ replace して
  // 早めに return し、認証状態の変化 (prev) を記録しないまま → (auth) に着く前にセッションが戻る →
  // get-started に着いても redirectDone がリセットされず、ログイン済みのまま get-started に取り残されていた。
  it("ログイン後に (app) で一瞬未ログインになり、get-started に着く前に戻ったら、着いたところで /(app) へ戻す", async () => {
    mockNav.segments = ["(auth)", "login-method"];
    await render(<RootLayout />);
    await setAuth(SIGNED_IN); // ログイン成功 → /(app)
    await go(["(app)"]);
    await setAuth(SIGNED_OUT); // 常時ガードが get-started へ replace
    await setAuth(SIGNED_IN); // その replace が着く前にセッションが戻る
    expect(replaced()).toEqual(["/(app)", "/(auth)/get-started"]);

    await go(["(auth)", "get-started"]); // 先の replace が着く

    expect(replaced()).toEqual(["/(app)", "/(auth)/get-started", "/(app)"]);
  });

  it("揺れた後にログイン済みのまま (app) に居続けるなら、それ以上 replace しない", async () => {
    mockGateAuth = SIGNED_IN;
    await render(<RootLayout />);
    await setAuth(SIGNED_OUT);
    await setAuth(SIGNED_IN);
    await go(["(app)", "editor"]);

    expect(replaced()).toEqual(["/(auth)/get-started"]);
  });
});

describe("成功条件 11: リカバリーガード (回帰が無いこと)", () => {
  it("リカバリーリンクで確立したセッションは /(app) ではなく reset-password へ送る", async () => {
    mockNav.segments = ["(auth)", "login-method"];
    await render(<RootLayout />);
    setPasswordRecoveryPending(true);
    await setAuth(SIGNED_IN);

    expect(replaced()).toContain("/(auth)/reset-password");
    expect(replaced()).not.toContain("/(app)");
  });

  it("リカバリー中に (app) へ移っても reset-password へ押し戻す", async () => {
    mockGateAuth = SIGNED_IN;
    mockNav.segments = ["(auth)", "reset-password"];
    await act(async () => setPasswordRecoveryPending(true));
    await render(<RootLayout />);
    mockRouter.replace.mockClear();

    await go(["(app)"]);

    expect(replaced()).toEqual(["/(auth)/reset-password"]);
  });
});

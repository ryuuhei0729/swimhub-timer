/**
 * Sprint Contract テストスケルトン
 * タスク 4: timer mobile AuthGate の自動ゲストモード廃止
 *
 * NOTE: このファイルはスケルトンのみ。
 * - Jest/Vitest 未セットアップのため Phase B で実装する。
 */

import React from "react";
import { act, render } from "@testing-library/react-native";
import RootLayout from "../app/_layout";
import { useEditorStore } from "../stores/editor-store";
// import { render } from "@testing-library/react-native";
// import RootLayout (AuthGate 部分) from "../app/_layout";

// AuthGate は _layout.tsx 内の内部コンポーネントのため、
// 統合テストとして RootLayout をレンダリングして検証する。

// --- 未認証・非ゲストのモック ---
// const unauthenticatedContext = {
//   user: null,
//   isAuthenticated: false,
//   guestMode: false,
//   loading: false,
//   continueAsGuest: jest.fn(),
// };

describe("AuthGate - 自動ゲストモード廃止", () => {
  describe("未認証・非ゲストで (app) グループにアクセスした場合", () => {
    it.todo("should redirect to /(auth)/get-started instead of calling continueAsGuest automatically");

    it.todo("should NOT call continueAsGuest automatically on app startup");
  });

  describe("ゲストで続けるボタンが get-started 画面にある場合", () => {
    it.todo("should render 'continue as guest' button on get-started screen");

    it.todo("should call continueAsGuest when 'continue as guest' button is pressed");

    it.todo("should navigate to /(app) after continueAsGuest is called");
  });

  describe("ログイン済みユーザー", () => {
    it.todo("should redirect from auth group to /(app) when user is authenticated");
  });
});

// ---------------------------------------------------------------------------
// timer-handoff Contract v1.1 §7 / 条件 26: 書き出し完了画面のシートからログインに行き、ログインに
// 成功したら、AuthGate はホームではなく書き出し完了画面へ戻す (replace("/(app)") → push("/(app)/export"))。
// 戻すのは「印 (editor-store の exportedVideoPath) があり、そのファイルが実在する」ときだけ。
// 印は、ログインしないまま書き出し画面以外の (app) の画面 (ホーム・エディタなど) へ移ったときと、
// 「完了」で消える。ログインせずに書き出し画面へ戻っただけでは消えない
// (「完了」と、戻った書き出し画面が動画を引き継ぐことは export-handoff-flow.test.tsx で確かめる)。
// RootLayout を描画し、認証状態と現在のルート (useSegments) を切り替えて AuthGate の動きを見る。
// ---------------------------------------------------------------------------

const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn() };
const mockNav = { segments: ["(app)"] as string[] };
const GUEST = { user: null, isAuthenticated: false, guestMode: true, loading: false };
const SIGNED_IN = {
  user: { id: "user-1" },
  isAuthenticated: true,
  guestMode: false,
  loading: false,
};
let mockGateAuth: typeof GUEST | typeof SIGNED_IN = GUEST;
const mockGateListeners = new Set<() => void>();
const mockFileState = { exists: true };

jest.mock("expo-router", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  return {
    Slot: () => null,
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
  supabase: { auth: { verifyOtp: jest.fn(), exchangeCodeForSession: jest.fn(), setSession: jest.fn() } },
}));
jest.mock("expo-linking", () => ({
  parse: jest.fn(() => ({ queryParams: {} })),
  getInitialURL: jest.fn(() => Promise.resolve(null)),
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock("expo-file-system", () => ({
  File: class MockFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFileState.exists;
    }
  },
}));

const EXPORTED = "file:///cache/swimhub-export.mp4";

async function go(segments: string[]) {
  await act(async () => {
    mockNav.segments = segments;
    mockGateListeners.forEach((l) => l());
  });
}
async function signIn() {
  await act(async () => {
    mockGateAuth = SIGNED_IN;
    mockGateListeners.forEach((l) => l());
  });
}

/** ゲストが書き出し完了画面からシートの「ログイン」でログイン画面へ行った状態 */
async function guestWentToLoginFromExport() {
  await render(<RootLayout />);
  await go(["(app)", "export"]);
  // useSwimHubHandoff の login() と同じ: 印を付けてからログイン画面へ
  useEditorStore.getState().setExportedVideoPath(EXPORTED);
  await go(["(auth)", "login-method"]);
}

describe("AuthGate — ログイン後の戻り先 (条件 26 / v1.1 §7)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGateAuth = GUEST;
    mockNav.segments = ["(app)"];
    mockFileState.exists = true;
    useEditorStore.getState().reset();
  });

  it("書き出し完了画面から行ったログインに成功したら、replace(/(app)) のあと書き出し完了画面を push する", async () => {
    await guestWentToLoginFromExport();
    await signIn();

    expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    expect(mockRouter.push).toHaveBeenCalledWith("/(app)/export");
    expect(mockRouter.replace.mock.invocationCallOrder[0]!).toBeLessThan(
      mockRouter.push.mock.invocationCallOrder[0]!,
    );
  });

  it("印のファイルが無ければ push せず、ホームに出す", async () => {
    mockFileState.exists = false;
    await guestWentToLoginFromExport();
    await signIn();

    expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("印が無い普通のログイン (ホームのチップなど) は push しない", async () => {
    await render(<RootLayout />);
    await go(["(auth)", "login-method"]);
    await signIn();

    expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("ログインせずに書き出し画面へ戻っても印は消さず、そこから改めてログインすると書き出し画面へ戻す", async () => {
    await guestWentToLoginFromExport();
    // ログイン画面から書き出し画面へ戻る (ログインしない)
    await go(["(app)", "export"]);
    expect(useEditorStore.getState().exportedVideoPath).toBe(EXPORTED);

    // もう一度シートの「ログイン」から行き、今度はログインする
    await go(["(auth)", "login-method"]);
    await signIn();

    expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    expect(mockRouter.push).toHaveBeenCalledWith("/(app)/export");
  });

  it.each([
    ["ホーム", ["(app)"]],
    ["エディタ", ["(app)", "editor"]],
  ])(
    "ログインしないまま書き出し画面を離れて%sへ移ったら印を消し、その後に別の経路でログインしても push しない",
    async (_label, segments) => {
      await guestWentToLoginFromExport();
      await go(["(app)", "export"]);
      await go(segments);
      expect(useEditorStore.getState().exportedVideoPath).toBeNull();

      // 後でホームのチップなどからログイン
      await go(["(auth)", "login-method"]);
      await signIn();

      expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
      expect(mockRouter.push).not.toHaveBeenCalled();
    },
  );

  it("ログイン画面にいる間 (まだログインしていない) は印を消さない", async () => {
    await guestWentToLoginFromExport();
    await go(["(auth)", "email-login"]);
    expect(useEditorStore.getState().exportedVideoPath).toBe(EXPORTED);
  });
});

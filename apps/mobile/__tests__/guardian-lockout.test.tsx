/**
 * Sprint Contract (2026-12-11 セキュリティ修正) F7 — timer の mobile に保護者アカウントで入れない。
 *   F7-3: どの経路 (メール・Google・Apple・リンク・起動時の復元) でも、保護者ならアプリ自身の signOut (local) を呼んで
 *         Alert で理由を出し、ログイン入口に戻る。判定が終わるまでアプリ本体の画面に入らない
 *   F7-4: 保護者でないと確定するまで RevenueCat の logIn を呼ばない (保護者のときは呼ばれない)
 *   F7-5 (D5): 判定結果をユーザー別に端末に保存。通信エラーで判定できないときは、保存があればそれを使い、
 *         無ければ通常ユーザーとして仮に通し、通信が戻ったら判定し直す。RevenueCat の logIn は確定まで呼ばない
 *   「F7 のサインアウト」: 常に scope: "local"
 *
 * 書き方:
 *  - RootLayout (本物の AuthGate) と本物の AuthProvider・useAuthState を描画し、Supabase のクライアントだけを偽物にする。
 *    偽物は本物と同じく、getSession で起動時のセッションを返し、onAuthStateChange の購読者にログイン・サインアウトを通知する。
 *    メール・Google・Apple・リンクのどれでログインしても、アプリには「SIGNED_IN でセッションが来た」としか見えないので、
 *    ログインの経路は SIGNED_IN の通知で、起動時の復元は getSession で再現する
 *  - 判定は supabase.rpc("is_guardian_account") (v2 の裁定: web・mobile・API とも。戻り値の null・false は「保護者でない」)
 *  - 「アプリ本体の画面に入った」は、Slot が (app) のルートを描画した回数で見る。router.replace で segments が変わる
 *  - 「通信が戻った」は、アプリが前面に戻った (AppState "active") で再現する (v2 の裁定: 再判定のきっかけは AppState。NetInfo は足さない)
 *  - 判定結果の保存は本物 (MMKV は jest.setup のモックで、ファイル内では中身が残る)。テストごとに別のユーザー id を使う。
 *    v2 の裁定「締め出しの signOut・clearMmkvCaches で消えない場所に保存」を確かめるため、clearMmkvCaches の偽物は
 *    本物 (lib/supabase.ts) と同じ MMKV のストア (supabase-auth-enc・supabase-auth) を空にする
 *  - Alert の文言は本物の i18n から引き、キーがあることも i18n.exists で確かめる
 */
import React from "react";
import { act, render } from "@testing-library/react-native";
import { Alert, AppState } from "react-native";
import RootLayout from "../app/_layout";
import i18n from "../lib/i18n";
import { supabase, clearMmkvCaches } from "../lib/supabase";
import { loginRevenueCat } from "../lib/revenucat";

// ---------------------------------------------------------------------------
// 偽の Supabase (状態は mock 接頭辞の変数で持ち、関数の中から遅れて読む)
// ---------------------------------------------------------------------------
type FakeSession = { access_token: string; user: { id: string; email: string } } | null;
/** true / false / null: 判定結果 (null は「保護者でない」)。"network": 通信エラー (PostgREST のエラー)。"throw": 例外。"pending": 解決を待つ */
type GuardianAnswer = boolean | null | "network" | "throw" | "pending";

const mockSb = {
  session: null as FakeSession,
  guardian: false as GuardianAnswer,
  pending: [] as ((value: unknown) => void)[],
  listeners: new Set<(event: string, session: FakeSession) => void>(),
};

function mockGuardianResult(answer: Exclude<GuardianAnswer, "pending">) {
  if (answer === "throw") return Promise.reject(new TypeError("Network request failed"));
  if (answer === "network") {
    return Promise.resolve({
      data: null,
      error: { message: "TypeError: Network request failed", details: "", hint: "", code: "" },
      status: 0,
    });
  }
  return Promise.resolve({ data: answer, error: null, status: 200 });
}

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({ data: { session: mockSb.session }, error: null })),
      onAuthStateChange: jest.fn((listener: (event: string, session: FakeSession) => void) => {
        mockSb.listeners.add(listener);
        return { data: { subscription: { unsubscribe: () => mockSb.listeners.delete(listener) } } };
      }),
      // 本物と同じく、セッションを消して購読者に SIGNED_OUT を通知する
      signOut: jest.fn(async (_options?: { scope?: string }) => {
        mockSb.session = null;
        for (const l of [...mockSb.listeners]) l("SIGNED_OUT", null);
        return { error: null };
      }),
      verifyOtp: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      setSession: jest.fn(),
    },
    rpc: jest.fn((name: string) => {
      if (name !== "is_guardian_account") {
        return Promise.resolve({ data: null, error: { code: "PGRST202", message: `unexpected rpc ${name}` } });
      }
      if (mockSb.guardian === "pending") {
        return new Promise((resolve) => mockSb.pending.push(resolve));
      }
      return mockGuardianResult(mockSb.guardian);
    }),
    from: jest.fn(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    })),
  },
  // 本物 (lib/supabase.ts の clearMmkvCaches) と同じく、認証のストアだけを空にする
  clearMmkvCaches: jest.fn(() => {
    const { createMMKV } = jest.requireMock<typeof import("react-native-mmkv")>("react-native-mmkv");
    createMMKV({ id: "supabase-auth-enc" }).clearAll();
    createMMKV({ id: "supabase-auth" }).clearAll();
  }),
}));

jest.mock("../lib/revenucat", () => ({
  initRevenueCat: jest.fn(),
  loginRevenueCat: jest.fn(async () => {}),
  logoutRevenueCat: jest.fn(async () => {}),
  addCustomerInfoUpdateListener: jest.fn(() => () => {}),
}));

// ---------------------------------------------------------------------------
// ルーティング: replace で segments が変わる。Slot は今の segments を描画し、(app) を描いた回数を数える
// ---------------------------------------------------------------------------
const mockNav = {
  segments: ["(app)"] as string[],
  appRenders: 0,
  listeners: new Set<() => void>(),
};
const mockRouter = {
  replace: jest.fn((href: string) => {
    mockNav.segments = href.replace(/^\//, "").split("/").filter(Boolean);
    mockNav.listeners.forEach((l) => l());
  }),
  push: jest.fn(),
  back: jest.fn(),
};

jest.mock("expo-router", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  const { Text } = jest.requireActual("react-native") as typeof import("react-native");
  const useNavSegments = () =>
    ReactActual.useSyncExternalStore(
      (l: () => void) => {
        mockNav.listeners.add(l);
        return () => {
          mockNav.listeners.delete(l);
        };
      },
      () => mockNav.segments,
    );
  return {
    Slot: () => {
      const segments = useNavSegments();
      if (segments[0] === "(app)") mockNav.appRenders += 1;
      return ReactActual.createElement(Text, { testID: `slot:${segments.join("/")}` });
    },
    useNavigationContainerRef: () => ({ isReady: () => false, getRootState: () => undefined }),
    useRouter: () => mockRouter,
    useSegments: useNavSegments,
  };
});

jest.mock("expo-font", () => ({ loadAsync: jest.fn().mockResolvedValue(undefined) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@expo-google-fonts/chakra-petch", () => ({ ChakraPetch_700Bold: "mock-font" }));
jest.mock("../providers/I18nProvider", () => ({
  I18nProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("../lib/ads/ads-sdk", () => ({ ensureAdsReady: jest.fn() }));
jest.mock("expo-linking", () => ({
  parse: jest.fn(() => ({ queryParams: {} })),
  getInitialURL: jest.fn(() => Promise.resolve(null)),
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------
const mockSignOut = supabase!.auth.signOut as unknown as jest.Mock;
const mockRpc = supabase!.rpc as unknown as jest.Mock;
const mockLoginRevenueCat = loginRevenueCat as unknown as jest.Mock;

const TITLE = "auth.guardianNotAllowed.title";
const DESCRIPTION = "auth.guardianNotAllowed.description";

let userSeq = 0;
/** テストごとに別のユーザー (判定結果の保存がテストをまたいで効かないように) */
function newSession(): NonNullable<FakeSession> {
  userSeq += 1;
  const id = `0d9f8e7c-6b5a-4c3d-9e2f-${String(userSeq).padStart(12, "0")}`;
  return { access_token: `token-${userSeq}`, user: { id, email: `user${userSeq}@example.com` } };
}

let alertSpy: jest.SpyInstance;
let appStateHandlers: ((state: string) => void)[] = [];

const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 50)));

async function waitUntil(label: string, predicate: () => boolean, timeoutMs = 1500) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`待っても ${label} にならなかった`);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 10)));
  }
}

function signOutArgs(): unknown[] {
  return mockSignOut.mock.calls.map((c) => c[0]);
}

/** 保護者の理由の Alert (タイトルと本文を本物の訳で照合する) が出た回数 */
function guardianAlerts(): number {
  return alertSpy.mock.calls.filter((c) => c[0] === i18n.t(TITLE) && c[1] === i18n.t(DESCRIPTION)).length;
}

function guardianRpcCalls(): number {
  return mockRpc.mock.calls.filter((c) => c[0] === "is_guardian_account").length;
}

/** ログイン (どの経路でも、アプリには SIGNED_IN でセッションが届く) */
async function signInWith(session: NonNullable<FakeSession>) {
  await act(async () => {
    mockSb.session = session;
    for (const l of [...mockSb.listeners]) l("SIGNED_IN", session);
  });
}

/** 通信が戻った: アプリがフォアグラウンドに戻る (v2 の裁定の再判定のきっかけ) */
async function connectionRestored() {
  await act(async () => {
    appStateHandlers.forEach((h) => h("active"));
  });
}

async function resolvePendingGuardian(answer: boolean) {
  await act(async () => {
    const pending = mockSb.pending.splice(0);
    pending.forEach((resolve) => resolve({ data: answer, error: null, status: 200 }));
  });
}

function expectLockedOut() {
  expect(signOutArgs().length).toBeGreaterThanOrEqual(1);
  for (const arg of signOutArgs()) expect(arg).toEqual({ scope: "local" });
  // アプリ自身の signOut (端末の後片付けをする) を通っている
  expect(clearMmkvCaches).toHaveBeenCalled();
  expect(guardianAlerts()).toBe(1);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSb.session = null;
  mockSb.guardian = false;
  mockSb.pending = [];
  mockNav.segments = ["(app)"];
  mockNav.appRenders = 0;
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  appStateHandlers = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, handler: (s: string) => void) => {
    appStateHandlers.push(handler);
    return { remove: () => (appStateHandlers = appStateHandlers.filter((h) => h !== handler)) };
  }) as unknown as typeof AppState.addEventListener);
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// テスト
// ---------------------------------------------------------------------------
describe("F7-6 (mobile で使うキー)", () => {
  it("i18n に auth.guardianNotAllowed.{title,description} がある", () => {
    expect(i18n.exists(TITLE)).toBe(true);
    expect(i18n.exists(DESCRIPTION)).toBe(true);
  });
});

describe("F7-3 起動時の復元 (保存されたセッションで起動)", () => {
  it("保護者: signOut (local)・理由の Alert・ログイン入口へ。アプリ本体は一度も描画しない", async () => {
    mockSb.session = newSession();
    mockSb.guardian = true;
    await render(<RootLayout />);

    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();
    expectLockedOut();
    expect(mockNav.appRenders).toBe(0);
    expect(mockRouter.replace).toHaveBeenCalledWith("/(auth)/get-started");
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  it("保護者でない: 判定してから (app) に入り、RevenueCat にそのユーザーでログインする", async () => {
    const session = newSession();
    mockSb.session = session;
    mockSb.guardian = false;
    await render(<RootLayout />);

    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    await settle();
    expect(guardianRpcCalls()).toBeGreaterThanOrEqual(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(guardianAlerts()).toBe(0);
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
  });

  it("判定の戻り値が null なら保護者でない (v2 の裁定): (app) に入り、RevenueCat にログインする", async () => {
    const session = newSession();
    mockSb.session = session;
    mockSb.guardian = null;
    await render(<RootLayout />);

    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    await settle();
    expect(guardianRpcCalls()).toBeGreaterThanOrEqual(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
  });

  it("判定が終わるまで (app) を描画せず、RevenueCat にもログインしない。保護者でないと分かったら入る", async () => {
    const session = newSession();
    mockSb.session = session;
    mockSb.guardian = "pending";
    await render(<RootLayout />);

    await waitUntil("判定の開始", () => guardianRpcCalls() > 0);
    await settle();
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();

    await resolvePendingGuardian(false);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("判定中に保護者と分かったら、(app) を描画しないまま締め出す", async () => {
    mockSb.session = newSession();
    mockSb.guardian = "pending";
    await render(<RootLayout />);

    await waitUntil("判定の開始", () => guardianRpcCalls() > 0);
    await resolvePendingGuardian(true);
    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();

    expectLockedOut();
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });
});

describe("F7-3 ログイン (メール・Google・Apple・リンクのどれでも、SIGNED_IN でセッションが届く)", () => {
  beforeEach(() => {
    mockNav.segments = ["(auth)", "email-login"];
  });

  it("保護者: signOut (local)・理由の Alert。(app) へは送らず、RevenueCat にもログインしない", async () => {
    mockSb.guardian = true;
    await render(<RootLayout />);
    await settle();

    await signInWith(newSession());
    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();

    expectLockedOut();
    expect(mockRouter.replace).not.toHaveBeenCalledWith("/(app)");
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  it("保護者でない: (app) へ送り、RevenueCat にログインする (従来どおり)", async () => {
    mockSb.guardian = false;
    await render(<RootLayout />);
    await settle();

    const session = newSession();
    await signInWith(session);
    await waitUntil("(app) への遷移", () => mockNav.appRenders > 0);

    expect(mockRouter.replace).toHaveBeenCalledWith("/(app)");
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
  });
});

describe("F7-5 (D5) 通信エラーで判定できないとき", () => {
  it.each<["network" | "throw", string]>([
    ["network", "PostgREST が通信エラーを返す"],
    ["throw", "例外を投げる"],
  ])("保存が無い (%s: %s): 通常ユーザーとして仮に (app) に通すが、RevenueCat にはログインしない", async (answer) => {
    mockSb.session = newSession();
    mockSb.guardian = answer;
    await render(<RootLayout />);

    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    await settle();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(guardianAlerts()).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  it("仮に通した後、通信が戻って保護者と分かったら締め出す", async () => {
    mockSb.session = newSession();
    mockSb.guardian = "network";
    await render(<RootLayout />);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);

    mockSb.guardian = true;
    await connectionRestored();
    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();

    expectLockedOut();
    expect(mockNav.segments[0]).toBe("(auth)");
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  it("仮に通した後、通信が戻って保護者でないと分かったら RevenueCat にログインする", async () => {
    const session = newSession();
    mockSb.session = session;
    mockSb.guardian = "network";
    await render(<RootLayout />);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();

    mockSb.guardian = false;
    await connectionRestored();
    await waitUntil("RevenueCat のログイン", () => mockLoginRevenueCat.mock.calls.length > 0);

    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("前回「保護者」と判定したユーザーは、圏外で起動しても保存した判定で締め出す (アプリ本体を描画しない)", async () => {
    const session = newSession();
    // 1回目: 通信できる状態で判定され、締め出される (判定結果が端末に保存される)
    mockSb.session = session;
    mockSb.guardian = true;
    const first = await render(<RootLayout />);
    await waitUntil("1回目のサインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();
    await first.unmount();

    // 2回目: 同じユーザーのセッションが残った状態で、圏外で起動する
    jest.clearAllMocks();
    alertSpy.mockClear();
    mockSb.listeners.clear();
    mockSb.session = session;
    mockSb.guardian = "network";
    mockNav.segments = ["(app)"];
    mockNav.appRenders = 0;
    await render(<RootLayout />);

    await waitUntil("2回目のサインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();
    expectLockedOut();
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  it("保存は別のユーザーに効かない: 保護者と判定された端末でも、別のユーザーが圏外で起動したら仮に通す", async () => {
    const guardianSession = newSession();
    mockSb.session = guardianSession;
    mockSb.guardian = true;
    const first = await render(<RootLayout />);
    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();
    await first.unmount();

    jest.clearAllMocks();
    alertSpy.mockClear();
    mockSb.listeners.clear();
    mockSb.session = newSession();
    mockSb.guardian = "network";
    mockNav.segments = ["(app)"];
    mockNav.appRenders = 0;
    await render(<RootLayout />);

    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    await settle();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(guardianAlerts()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Sprint Contract v3 の差し戻し R2: 保存値があるときは判定の RPC を待たない (D5 のプールサイドの意図)。
//   保存値が「保護者でない」: RPC を待たずにアプリ本体に入れ、RevenueCat の logIn も呼び、裏で判定し直す (保護者と出たら締め出す)
//   保存値が「保護者」: RPC を待たずに締め出す
//   保存値が無い: 従来どおり RPC を待つ (上の「判定が終わるまで (app) を描画せず…」で確かめている)
// 1回目の起動で通信できる状態で判定させて保存値を作り、2回目の起動では RPC を解決させない ("pending") で確かめる。
// ---------------------------------------------------------------------------
describe("R2 保存値があるときは判定の RPC を待たない", () => {
  /** 1回目の起動: 通信できる状態で判定させ、判定結果を端末に保存させる */
  async function firstLaunchSaves(session: NonNullable<FakeSession>, isGuardian: boolean) {
    mockSb.session = session;
    mockSb.guardian = isGuardian;
    const first = await render(<RootLayout />);
    if (isGuardian) {
      await waitUntil("1回目の締め出し", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    } else {
      await waitUntil("1回目の (app) の描画", () => mockNav.appRenders > 0);
    }
    await settle();
    await first.unmount();
  }

  /** 2回目の起動: 同じユーザーのセッションが残っていて、判定の RPC は返ってこない */
  async function relaunchWithPendingRpc(session: NonNullable<FakeSession>) {
    jest.clearAllMocks();
    alertSpy.mockClear();
    mockSb.listeners.clear();
    mockSb.pending = [];
    mockSb.session = session;
    mockSb.guardian = "pending";
    mockNav.segments = ["(app)"];
    mockNav.appRenders = 0;
    await render(<RootLayout />);
  }

  it("保存値が「保護者でない」: RPC が返らないままでも (app) を描画し、RevenueCat にログインする", async () => {
    const session = newSession();
    await firstLaunchSaves(session, false);
    await relaunchWithPendingRpc(session);

    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    await waitUntil("RevenueCat のログイン", () => mockLoginRevenueCat.mock.calls.length > 0);
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
    expect(mockSb.pending.length).toBeGreaterThanOrEqual(1); // 裏で判定し直している (まだ返っていない)
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("保存値が「保護者でない」: 先に入れた後、裏の判定が保護者と返したら締め出す", async () => {
    const session = newSession();
    await firstLaunchSaves(session, false);
    await relaunchWithPendingRpc(session);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);

    await resolvePendingGuardian(true);
    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();

    expectLockedOut();
    expect(mockNav.segments[0]).toBe("(auth)");
  });

  it("保存値が「保護者でない」: 裏の判定も保護者でないと返したら、そのまま使い続ける", async () => {
    const session = newSession();
    await firstLaunchSaves(session, false);
    await relaunchWithPendingRpc(session);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);

    await resolvePendingGuardian(false);
    await settle();

    expect(mockSignOut).not.toHaveBeenCalled();
    expect(guardianAlerts()).toBe(0);
    expect(mockNav.segments[0]).toBe("(app)");
  });

  it("保存値が「保護者」: RPC が返らないままでも締め出す (アプリ本体を描画せず、RevenueCat にもログインしない)", async () => {
    const session = newSession();
    await firstLaunchSaves(session, true);
    await relaunchWithPendingRpc(session);

    await waitUntil("サインアウト", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await settle();

    expectLockedOut();
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });

  // 「判定結果をユーザー別に保存」(D5) は判定のたびに保存値を更新する前提。保存値が「保護者」のときに RPC を
  // 呼ばないと、保護者でなくなった (チームが保護者の役割を外した) 利用者が、その端末では二度と入れなくなる
  it("保存値が「保護者」でも、待たずに締め出した後で判定し直し、保護者でなくなっていたら次のログインでは入れる", async () => {
    const session = newSession();
    await firstLaunchSaves(session, true);
    // 2回目の起動: 通信でき、もう保護者ではない
    jest.clearAllMocks();
    alertSpy.mockClear();
    mockSb.listeners.clear();
    mockSb.session = session;
    mockSb.guardian = false;
    mockNav.segments = ["(app)"];
    mockNav.appRenders = 0;
    await render(<RootLayout />);
    await waitUntil("締め出し (保存値による)", () => mockSignOut.mock.calls.length > 0 && guardianAlerts() > 0);
    await waitUntil("判定し直しの RPC", () => guardianRpcCalls() > 0);
    await settle();

    // 同じ端末で同じユーザーがもう一度ログインする
    await signInWith(session);
    await waitUntil("(app) の描画", () => mockNav.appRenders > 0);
    expect(mockLoginRevenueCat).toHaveBeenCalledWith(session.user.id);
  });

  it("保存値が無い: 従来どおり RPC を待つ (返るまで (app) を描画せず、RevenueCat にもログインしない)", async () => {
    mockSb.session = newSession();
    mockSb.guardian = "pending";
    await render(<RootLayout />);

    await waitUntil("判定の開始", () => guardianRpcCalls() > 0);
    await settle();
    expect(mockNav.appRenders).toBe(0);
    expect(mockLoginRevenueCat).not.toHaveBeenCalled();
  });
});

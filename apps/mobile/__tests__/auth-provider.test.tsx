/**
 * contexts/AuthProvider.tsx — トラック1 (ゲスト廃止とログアウト範囲の変更) Sprint Contract。
 *   成功条件 10: 通常のログアウトは supabase.auth.signOut({ scope: "local" }) を呼び、global (引数なし・
 *                { scope: "global" }) は呼ばない。失敗時のフォールバックも local。
 *                失敗しても MMKV のキャッシュ・計測要求・editor-store が消えるのは従来どおり
 *   成功条件 6 : サインアウトで計測要求が消える
 *   D1        : subscriptionResolved は「ログイン中で、そのユーザーのプランが確定したとき」だけ true
 *               (ゲストの「常に true」は無くなる)
 *
 * supabase.auth.signOut のモックは引数をそのまま記録し、呼び出し引数を assert する。
 * 計測要求のストアは本物 (MMKV は jest.setup のモック)。
 *
 * editor-store の reset は AuthProvider が `await import("../stores/editor-store")` で読んでから呼ぶが、
 * jest では動的 import が ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG で必ず失敗し (catch で握られる)、
 * reset が走らない。そのためここでは検証できない (手動の Checklist で確かめる)。
 */
import React, { useEffect } from "react";
import { act, render } from "@testing-library/react-native";
import { AuthProvider, useAuth, type AuthContextType } from "../contexts/AuthProvider";
import { supabase, clearMmkvCaches } from "../lib/supabase";
import { logoutRevenueCat } from "../lib/revenucat";
import {
  clearMeasureRequest,
  getMeasureRequest,
  saveMeasureRequest,
} from "../stores/measure-request-store";
import { isPasswordRecoveryPending, setPasswordRecoveryPending } from "../lib/passwordRecovery";

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: { signOut: jest.fn() },
    from: jest.fn(),
    // F7: AuthProvider が保護者かを判定する (is_guardian_account)。保護者でないと答える
    rpc: jest.fn(async () => ({ data: false, error: null })),
  },
  clearMmkvCaches: jest.fn(),
}));

jest.mock("../lib/revenucat", () => ({
  initRevenueCat: jest.fn(),
  loginRevenueCat: jest.fn(),
  logoutRevenueCat: jest.fn(async () => {}),
  addCustomerInfoUpdateListener: jest.fn(() => () => {}),
}));

type MockAuthState = {
  user: { id: string; email: string } | null;
  session: { access_token: string } | null;
  loading: boolean;
};
const SIGNED_IN_STATE: MockAuthState = {
  user: { id: "user-1", email: "a@example.com" },
  session: { access_token: "t" },
  loading: false,
};
let mockAuthState: MockAuthState = SIGNED_IN_STATE;
jest.mock("@swimhub-timer/shared/hooks", () => ({
  useAuthState: () => mockAuthState,
}));

const mockSignOut = supabase!.auth.signOut as unknown as jest.Mock;
const mockFrom = supabase!.from as unknown as jest.Mock;

/** user_subscriptions の取得結果を返すクエリのフェイク (select → eq → maybeSingle) */
function subscriptionQuery(result: { data: unknown; error: unknown }) {
  return {
    select: () => ({ eq: () => ({ maybeSingle: async () => result }) }),
  };
}

const ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const REQUEST = { requestId: ID, distance: 100, returnUrl: `swimhub://timer-result/${ID}` };

let ctx: AuthContextType | null = null;
function Capture() {
  const value = useAuth();
  useEffect(() => {
    ctx = value;
  });
  return null;
}
async function renderProvider() {
  ctx = null;
  await render(
    <AuthProvider>
      <Capture />
    </AuthProvider>,
  );
  if (!ctx) throw new Error("AuthContext を取得できなかった");
}
async function signOut() {
  let result: { error: Error | null } | undefined;
  await act(async () => {
    result = await ctx!.signOut();
  });
  return result!;
}

/** signOut に渡された引数 (呼び出しごと)。引数なしの呼び出しは undefined */
function signOutArgs(): unknown[] {
  return mockSignOut.mock.calls.map((c) => c[0]);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthState = SIGNED_IN_STATE;
  mockSignOut.mockReset().mockResolvedValue({ error: null });
  mockFrom.mockReset().mockImplementation(() => subscriptionQuery({ data: null, error: null }));
  clearMeasureRequest();
  setPasswordRecoveryPending(false);
});

describe("成功条件 10: ログアウトはこの端末のこのアプリだけ (scope: local)", () => {
  it("通常のログアウトは signOut({ scope: \"local\" }) を1回だけ呼ぶ", async () => {
    await renderProvider();
    const result = await signOut();

    expect(result.error).toBeNull();
    expect(signOutArgs()).toEqual([{ scope: "local" }]);
  });

  it("global (引数なし・scope: global・scope: others) では一度も呼ばない", async () => {
    await renderProvider();
    await signOut();

    for (const arg of signOutArgs()) {
      expect(arg).toEqual({ scope: "local" });
    }
    expect(signOutArgs()).not.toContainEqual(undefined);
    expect(signOutArgs()).not.toContainEqual({ scope: "global" });
    expect(signOutArgs()).not.toContainEqual({ scope: "others" });
  });

  it("RevenueCat からもログアウトする (従来どおり)", async () => {
    await renderProvider();
    await signOut();
    expect(logoutRevenueCat).toHaveBeenCalledTimes(1);
  });

  it("signOut がエラーを返したとき、フォールバックも local だけで呼ぶ", async () => {
    mockSignOut.mockResolvedValueOnce({ error: new Error("network") });
    await renderProvider();
    await signOut();

    // 1回目 (通常) がエラー → local でもう1回 (フォールバック)。フォールバックが呼ばれなければ1回で赤になる
    expect(signOutArgs()).toEqual([{ scope: "local" }, { scope: "local" }]);
  });

  it("signOut が例外を投げたとき、フォールバックも local だけで呼ぶ", async () => {
    mockSignOut.mockRejectedValueOnce(new Error("offline"));
    await renderProvider();
    const result = await signOut();

    expect(result.error).toBeNull();
    // 1回目 (通常) が例外 → catch で local をもう1回
    expect(signOutArgs()).toEqual([{ scope: "local" }, { scope: "local" }]);
  });

  it("local のフォールバックまで失敗したらエラーを返す (クラッシュしない)", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    mockSignOut.mockRejectedValue(new Error("storage broken"));
    await renderProvider();
    const result = await signOut();

    expect(result.error).toBeInstanceOf(Error);
    expect(signOutArgs()).toEqual([{ scope: "local" }, { scope: "local" }]);
    consoleError.mockRestore();
  });
});

describe("成功条件 10・6: ログアウトで端末の状態を片付ける (成功しても失敗しても従来どおり)", () => {
  function seedLocalState() {
    saveMeasureRequest(REQUEST);
    setPasswordRecoveryPending(true);
  }
  function expectCleaned() {
    expect(clearMmkvCaches).toHaveBeenCalled();
    expect(getMeasureRequest()).toBeNull();
    expect(isPasswordRecoveryPending()).toBe(false);
  }

  it("成功したとき", async () => {
    await renderProvider();
    seedLocalState();
    await signOut();
    expectCleaned();
  });

  it("signOut がエラーを返したとき", async () => {
    mockSignOut.mockResolvedValue({ error: new Error("network") });
    await renderProvider();
    seedLocalState();
    await signOut();
    expectCleaned();
  });

  it("signOut が例外を投げ、local のフォールバックも失敗したとき", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    mockSignOut.mockRejectedValue(new Error("offline"));
    await renderProvider();
    seedLocalState();
    await signOut();
    expectCleaned();
    consoleError.mockRestore();
  });
});

describe("D1: ゲストの廃止 (AuthContext)", () => {
  it("未ログインでは subscriptionResolved は false (ゲストの「常に確定」は無い)", async () => {
    mockAuthState = { user: null, session: null, loading: false };
    await renderProvider();
    expect(ctx!.isAuthenticated).toBe(false);
    expect(ctx!.subscriptionResolved).toBe(false);
  });

  it("ログイン中は、そのユーザーのプランを取得できたら subscriptionResolved が true になる", async () => {
    mockFrom.mockImplementation(() =>
      subscriptionQuery({
        data: {
          plan: "premium",
          status: "active",
          cancel_at_period_end: false,
          premium_expires_at: null,
          trial_end: null,
        },
        error: null,
      }),
    );
    await renderProvider();
    expect(ctx!.subscriptionResolved).toBe(true);
    expect(ctx!.subscription?.plan).toBe("premium");
  });

  it("ログイン中でもプランの取得に失敗している間は subscriptionResolved が false のまま", async () => {
    mockFrom.mockImplementation(() => subscriptionQuery({ data: null, error: { message: "offline" } }));
    await renderProvider();
    expect(ctx!.subscriptionResolved).toBe(false);
  });

  it("AuthContext に guestMode・continueAsGuest が無い", async () => {
    await renderProvider();
    expect(ctx).not.toHaveProperty("guestMode");
    expect(ctx).not.toHaveProperty("continueAsGuest");
  });
});

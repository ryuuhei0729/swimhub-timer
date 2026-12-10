/**
 * アカウント画面 (app/(app)/account.tsx) — トラック1 (ゲスト廃止) Sprint Contract。
 *   成功条件 12: 復元・アップグレード・プラン表示が従来どおり。PlanFeatureList にゲストの値が無い。
 *                ゲスト用の「ログインしてアップグレード」(paywall.loginToUpgrade) は無い
 *   成功条件 10: 「ログアウト」は確認のあと AuthProvider の signOut を呼ぶ (scope は auth-provider.test.tsx で確かめる)
 *
 * アカウント画面はログイン中にしか開けない (AuthGate)。free と premium のログイン中ユーザーで描画する。
 */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import AccountScreen from "../app/(app)/account";
import { restorePurchases } from "../lib/revenucat";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
}));

jest.mock("../lib/revenucat", () => ({
  restorePurchases: jest.fn(),
}));
jest.mock("../lib/ads/ads-sdk", () => ({
  isAdPrivacyOptionsRequired: jest.fn(async () => false),
  showAdPrivacyOptions: jest.fn(async () => {}),
}));
jest.mock("../lib/api-client", () => ({
  deleteAccount: jest.fn(async () => ({ success: true })),
  ApiError: class ApiError extends Error {},
}));

const mockSignOut = jest.fn(async (): Promise<{ error: Error | null }> => ({ error: null }));
const mockRefreshSubscription = jest.fn(async () => {});
const FREE_SUBSCRIPTION = {
  plan: "free" as const,
  status: null,
  cancelAtPeriodEnd: false,
  premiumExpiresAt: null,
  trialEnd: null,
};
const PREMIUM_SUBSCRIPTION = {
  plan: "premium" as const,
  status: "active" as const,
  cancelAtPeriodEnd: false,
  premiumExpiresAt: null,
  trialEnd: null,
};
type Sub = typeof FREE_SUBSCRIPTION | typeof PREMIUM_SUBSCRIPTION | null;
let mockSubscription: Sub = FREE_SUBSCRIPTION;
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "swimmer@example.com" },
    session: { access_token: "t" },
    loading: false,
    isAuthenticated: true,
    subscription: mockSubscription,
    subscriptionResolved: true,
    signOut: mockSignOut,
    refreshSubscription: mockRefreshSubscription,
  }),
}));

const mockRestorePurchases = restorePurchases as jest.Mock;
type AlertButton = { text?: string; style?: string; onPress?: () => unknown };
let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockSubscription = FREE_SUBSCRIPTION;
  mockSignOut.mockReset().mockResolvedValue({ error: null });
  mockRestorePurchases.mockReset().mockResolvedValue({ entitlements: {} });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

/** 直近の Alert.alert のうち、text が key のボタンを押す */
async function pressAlertButton(key: string) {
  const calls = alertSpy.mock.calls as [string, string?, AlertButton[]?][];
  const button = [...calls].reverse().flatMap((c) => c[2] ?? []).find((b) => b.text === key);
  if (!button) throw new Error(`Alert に "${key}" のボタンが無い`);
  await act(async () => {
    await button.onPress?.();
  });
}

describe("成功条件 12: free のログイン中ユーザー", () => {
  it("メールアドレスと Free のバッジを出す", async () => {
    const screen = await render(<AccountScreen />);
    expect(screen.getByText("swimmer@example.com")).toBeTruthy();
    expect(screen.getByText("auth.planFree")).toBeTruthy();
    expect(screen.queryByText("auth.planGuest")).toBeNull();
  });

  it("PlanFeatureList は free の値を出し、ゲストの値 (planFeature.*GuestValue) は出さない", async () => {
    const screen = await render(<AccountScreen />);
    expect(screen.getByText("planFeature.exportFreeValue")).toBeTruthy();
    expect(screen.queryAllByText(/^planFeature\..*GuestValue$/)).toHaveLength(0);
  });

  it("「Premium にアップグレード」で paywall へ進み、ゲスト用の「ログインしてアップグレード」は無い", async () => {
    const screen = await render(<AccountScreen />);
    expect(screen.queryByText("paywall.loginToUpgrade")).toBeNull();

    await fireEvent.press(screen.getByText("account.upgradeToPremium"));

    expect(mockRouter.push).toHaveBeenCalledWith("/(app)/paywall");
    expect(mockRouter.push).not.toHaveBeenCalledWith("/(auth)/get-started");
  });

  it("「購入を復元」で復元してプランを取り直す (ログイン画面へは行かない)", async () => {
    const screen = await render(<AccountScreen />);
    await fireEvent.press(screen.getByText("paywall.restore"));

    await waitFor(() => expect(mockRefreshSubscription).toHaveBeenCalledTimes(1));
    expect(mockRestorePurchases).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith("paywall.restoreSuccess", "paywall.restoreSuccessMessage");
    expect(mockRouter.push).not.toHaveBeenCalledWith("/(auth)/get-started");
  });

  it("復元に失敗したらエラーを出す", async () => {
    mockRestorePurchases.mockRejectedValue(new Error("network"));
    const screen = await render(<AccountScreen />);
    await fireEvent.press(screen.getByText("paywall.restore"));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith("common.error", "paywall.restoreFailed"));
  });
});

describe("成功条件 12: Premium のユーザー", () => {
  it("Premium のバッジを出し、アップグレードの案内を出さない", async () => {
    mockSubscription = PREMIUM_SUBSCRIPTION;
    const screen = await render(<AccountScreen />);
    expect(screen.getByText("auth.planPremium")).toBeTruthy();
    expect(screen.queryByText("account.upgradeToPremium")).toBeNull();
    expect(screen.queryByText("paywall.loginToUpgrade")).toBeNull();
    // 復元はこれまでどおり出る
    expect(screen.getByText("paywall.restore")).toBeTruthy();
  });
});

describe("成功条件 10: ログアウト", () => {
  // この画面が確かめるのは「signOut を1回呼び、(app) へ replace する」まで。replace 後に未ログインのまま
  // (app) に残らず get-started へ押し戻されることは、auth-gate.test.tsx の
  // 「ログアウト後 (account の replace("/(app)") でホームへ) も未ログインのまま (app) に残らない」で確かめる。
  it("確認でログアウトを選ぶと signOut を1回だけ呼び、(app) へ replace する", async () => {
    const screen = await render(<AccountScreen />);
    await fireEvent.press(screen.getByLabelText("auth.logout"));
    expect(mockSignOut).not.toHaveBeenCalled();

    await pressAlertButton("auth.logout");

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace.mock.calls).toEqual([["/(app)"]]);
  });

  it("確認でキャンセルするとログアウトしない", async () => {
    const screen = await render(<AccountScreen />);
    await fireEvent.press(screen.getByLabelText("auth.logout"));
    await pressAlertButton("common.cancel");
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it("signOut がエラーを返したら、生のエラー文ではなく「ログアウトに失敗」を出す", async () => {
    mockSignOut.mockResolvedValue({ error: new Error("AuthApiError: raw message") });
    const screen = await render(<AccountScreen />);
    await fireEvent.press(screen.getByLabelText("auth.logout"));
    await pressAlertButton("auth.logout");

    expect(alertSpy).toHaveBeenCalledWith("common.error", "auth.errors.logoutFailed");
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

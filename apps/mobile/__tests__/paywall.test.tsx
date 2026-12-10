/**
 * paywall 画面 (app/(app)/paywall.tsx) — トラック1 (ゲスト廃止) Sprint Contract 成功条件 12。
 *   購入・復元・paywall が従来どおり。PlanComparisonTable は free と premium の2列 (guest 列が無い)。
 *   ゲスト用の「ログインしてアップグレード」(paywall.loginToUpgrade) は無い。
 *
 * paywall はログイン中にしか開けない (AuthGate)。ここでは free と premium のログイン中ユーザーで描画する。
 * 文言はキーで探す (react-i18next はキーを返すモック)。RevenueCat はモック。
 */
import React from "react";
import { Alert } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import PaywallScreen from "../app/(app)/paywall";
import { getOfferings, purchasePackage, restorePurchases } from "../lib/revenucat";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
}));

jest.mock("../lib/revenucat", () => ({
  getOfferings: jest.fn(),
  purchasePackage: jest.fn(),
  restorePurchases: jest.fn(),
}));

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
    signOut: jest.fn(async () => ({ error: null })),
    refreshSubscription: mockRefreshSubscription,
  }),
}));

const ANNUAL = { identifier: "annual", product: { price: 6000, priceString: "¥6,000", currencyCode: "JPY" } };
const MONTHLY = { identifier: "monthly", product: { price: 600, priceString: "¥600", currencyCode: "JPY" } };

const mockGetOfferings = getOfferings as jest.Mock;
const mockPurchasePackage = purchasePackage as jest.Mock;
const mockRestorePurchases = restorePurchases as jest.Mock;
let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockSubscription = FREE_SUBSCRIPTION;
  mockGetOfferings.mockReset().mockResolvedValue({ current: { annual: ANNUAL, monthly: MONTHLY } });
  mockPurchasePackage.mockReset().mockResolvedValue({ entitlements: {} });
  mockRestorePurchases.mockReset().mockResolvedValue({ entitlements: {} });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

async function renderLoaded() {
  const screen = await render(<PaywallScreen />);
  await waitFor(() => expect(screen.getByText("paywall.title")).toBeTruthy());
  return screen;
}

describe("成功条件 12: free のログイン中ユーザー", () => {
  it("購入ボタン (トライアル未使用なら「無料トライアルを開始」) と復元ボタンが出て、ゲスト用の「ログインしてアップグレード」は無い", async () => {
    const screen = await renderLoaded();
    expect(screen.getByText("paywall.startTrial")).toBeTruthy();
    expect(screen.getByText("paywall.restore")).toBeTruthy();
    expect(screen.queryByText("paywall.loginToUpgrade")).toBeNull();
  });

  it("購入ボタンで、選ばれている年額のパッケージを購入し、プランを取り直す (ログイン画面へは行かない)", async () => {
    const screen = await renderLoaded();
    await fireEvent.press(screen.getByText("paywall.startTrial"));

    await waitFor(() => expect(mockRefreshSubscription).toHaveBeenCalledTimes(1));
    expect(mockPurchasePackage).toHaveBeenCalledWith(ANNUAL);
    expect(alertSpy).toHaveBeenCalledWith(
      "paywall.purchaseSuccess",
      "paywall.purchaseSuccessMessage",
      expect.any(Array),
    );
    expect(mockRouter.push).not.toHaveBeenCalledWith("/(auth)/get-started");
  });

  it("月額を選んでから購入すると月額のパッケージを購入する", async () => {
    const screen = await renderLoaded();
    await fireEvent.press(screen.getByText("paywall.monthly"));
    await fireEvent.press(screen.getByText("paywall.startTrial"));

    await waitFor(() => expect(mockPurchasePackage).toHaveBeenCalledWith(MONTHLY));
  });

  it("購入に失敗したらエラーを出し、クラッシュしない", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    mockPurchasePackage.mockRejectedValue(new Error("cancelled"));
    const screen = await renderLoaded();
    await fireEvent.press(screen.getByText("paywall.startTrial"));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith("common.error", "paywall.purchaseFailed"));
    expect(mockRefreshSubscription).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("復元ボタンで購入を復元し、プランを取り直す (ログイン画面へは行かない)", async () => {
    const screen = await renderLoaded();
    await fireEvent.press(screen.getByText("paywall.restore"));

    await waitFor(() => expect(mockRefreshSubscription).toHaveBeenCalledTimes(1));
    expect(mockRestorePurchases).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalledWith("/(auth)/get-started");
  });

  it("オファリングを取れないときは案内と「再試行」を出す", async () => {
    mockGetOfferings.mockRejectedValue(new Error("offline"));
    const screen = await renderLoaded();
    expect(screen.getByText("paywall.offeringsError")).toBeTruthy();
    expect(screen.getByText("common.retry")).toBeTruthy();
  });
});

describe("成功条件 12: PlanComparisonTable は free と premium の2列", () => {
  it("列見出しは Free と Premium だけで、ゲストの列が無い", async () => {
    const screen = await renderLoaded();
    expect(screen.getByText("planComparison.columnFree")).toBeTruthy();
    expect(screen.getByText("planComparison.columnPremium")).toBeTruthy();
    expect(screen.queryByText("planComparison.columnGuest")).toBeNull();
  });

  it("ゲストの値 (planComparison.value*Guest) が1つも無い", async () => {
    const screen = await renderLoaded();
    expect(screen.queryAllByText(/^planComparison\.value.*Guest$/)).toHaveLength(0);
  });

  it("各機能の行に free と premium の値が1つずつ出る", async () => {
    const screen = await renderLoaded();
    for (const feature of ["Export", "Resolution", "Splits", "Watermark", "Ads"]) {
      expect(screen.getAllByText(`planComparison.value${feature}Free`)).toHaveLength(1);
      expect(screen.getAllByText(`planComparison.value${feature}Premium`)).toHaveLength(1);
    }
  });

  it("free のユーザーには「現在」のバッジが1つだけ出る", async () => {
    const screen = await renderLoaded();
    expect(screen.getAllByText("planComparison.currentPlan")).toHaveLength(1);
  });
});

describe("成功条件 12: Premium のユーザー", () => {
  it("「すでに Premium プランです」を出し、購入ボタンを出さない", async () => {
    mockSubscription = PREMIUM_SUBSCRIPTION;
    const screen = await render(<PaywallScreen />);
    await waitFor(() => expect(screen.getByText("paywall.alreadyPremium")).toBeTruthy());
    expect(screen.queryByText("paywall.startTrial")).toBeNull();
    expect(screen.queryByText("paywall.subscribe")).toBeNull();
  });
});

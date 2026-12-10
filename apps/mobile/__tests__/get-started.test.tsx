/**
 * トラック1 (ゲスト廃止) Sprint Contract — 最初の画面 (app/(auth)/get-started.tsx)。
 *   成功条件 1: ゲストを選ぶボタン (get-started-guest-button・「ログインせずに試す」) が無い
 *   成功条件 2: 「アカウントをお持ちの方は ログイン」の「ログイン」(get-started-login-link) で /(auth)/login-method へ push する。
 *               Apple・Google・メールでの登録はこれまでどおり
 *   成功条件 6: SwimHub からの計測要求 (useMeasureRequest) がある間は、要求があることを知らせる1行
 *               (get-started-measure-request-notice / handoff.measureRequestLoginNotice) と
 *               「キャンセルして戻る」(get-started-measure-request-cancel / handoff.cancelAndReturn) を出す。
 *               キャンセルは MeasureRequestBanner と同じ (要求を消して returnUrl を開く)
 *   契約オーナー決定 3: ログインが必要な理由は出さない (この画面に新しく足すのは上の文言だけ)
 *
 * 文言はキーで探す (react-i18next はキーを返すモック)。要求のストアは本物 (MMKV は jest.setup のモック)。
 * 未ログインで measure を受けて要求が保存されること自体は rootLayoutAuthDeepLink.test.tsx で確かめる。
 */
import React from "react";
import { Linking } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import GetStartedScreen from "../app/(auth)/get-started";
import {
  MEASURE_REQUEST_TTL_MS,
  clearMeasureRequest,
  getMeasureRequest,
  saveMeasureRequest,
} from "../stores/measure-request-store";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
}));

// 未ログイン。ゲスト廃止後の AuthContext には guestMode / continueAsGuest が無い
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({
    user: null,
    session: null,
    loading: false,
    isAuthenticated: false,
    subscription: null,
    subscriptionResolved: false,
    signOut: jest.fn(async () => ({ error: null })),
    refreshSubscription: jest.fn(async () => {}),
  }),
}));

const mockSignInWithGoogle = jest.fn(async () => ({ success: true }));
jest.mock("../hooks/useGoogleAuth", () => ({
  useGoogleAuth: () => ({
    signInWithGoogle: mockSignInWithGoogle,
    loading: false,
    error: null,
    clearError: jest.fn(),
  }),
}));

const mockSignInWithApple = jest.fn(async () => ({ success: true }));
jest.mock("../hooks/useAppleAuth", () => ({
  useAppleAuth: () => ({
    signInWithApple: mockSignInWithApple,
    loading: false,
    error: null,
    clearError: jest.fn(),
    isAvailable: true,
  }),
}));

const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const RETURN_URL = `swimhub://timer-result/${REQUEST_ID}`;
const REQUEST = { requestId: REQUEST_ID, distance: 100, returnUrl: RETURN_URL };

const NOTICE_ID = "get-started-measure-request-notice";
const CANCEL_ID = "get-started-measure-request-cancel";
const LOGIN_LINK_ID = "get-started-login-link";

let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  clearMeasureRequest();
  openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
});

afterEach(() => {
  openURL.mockRestore();
  jest.useRealTimers();
});

describe("成功条件 1: ゲストで始める手段が無い", () => {
  it("get-started-guest-button が無い", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByTestId("get-started-guest-button")).toBeNull();
  });

  it("「ログインせずに試す」(auth.continueAsGuest) の文言が無い", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByText("auth.continueAsGuest")).toBeNull();
    expect(screen.queryByLabelText("auth.continueAsGuest")).toBeNull();
  });

  it("どのボタンを押しても /(app) へは移らない (ログインせずに中へ入る経路が無い)", async () => {
    const screen = await render(<GetStartedScreen />);
    for (const button of screen.queryAllByRole("button")) {
      await fireEvent.press(button);
    }
    for (const link of screen.queryAllByRole("link")) {
      await fireEvent.press(link);
    }
    const loginLink = screen.queryByTestId(LOGIN_LINK_ID);
    if (loginLink) await fireEvent.press(loginLink);

    const destinations = [...mockRouter.push.mock.calls, ...mockRouter.replace.mock.calls].map(
      (c) => c[0] as string,
    );
    expect(destinations.filter((d) => d.startsWith("/(app)"))).toEqual([]);
  });
});

describe("成功条件 2: 「アカウントをお持ちの方は ログイン」", () => {
  it("「アカウントをお持ちの方は」と「ログイン」が出る", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.getByText(/auth\.getStarted\.haveAccount/)).toBeTruthy();
    expect(screen.getByTestId(LOGIN_LINK_ID)).toBeTruthy();
    expect(screen.getByText(/auth\.getStarted\.loginLink/)).toBeTruthy();
  });

  it("「ログイン」を押すと /(auth)/login-method へ push する (replace ではない)", async () => {
    const screen = await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByTestId(LOGIN_LINK_ID));

    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith("/(auth)/login-method");
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("Apple・Google の登録ボタンはこれまでどおり出て、押すとそれぞれのサインインを呼ぶ", async () => {
    const screen = await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByText("auth.getStarted.withApple"));
    await fireEvent.press(screen.getByText("auth.getStarted.withGoogle"));

    expect(mockSignInWithApple).toHaveBeenCalledTimes(1);
    expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1);
  });

  it("メールで登録はこれまでどおり /(auth)/email-signup へ push する", async () => {
    const screen = await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByText("auth.getStarted.withEmail"));
    expect(mockRouter.push).toHaveBeenCalledWith("/(auth)/email-signup");
  });

  it("オーナー決定 3: 要求が無いときは、ログインが必要な理由や計測要求の1行を出さない", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    expect(screen.queryByText(/handoff\.measureRequestLoginNotice/)).toBeNull();
    expect(screen.queryByText(/auth\.loginToStart/)).toBeNull();
  });
});

describe("成功条件 6: SwimHub からの計測要求があるとき", () => {
  it("要求があることを知らせる1行と「キャンセルして戻る」を出す", async () => {
    saveMeasureRequest(REQUEST);
    const screen = await render(<GetStartedScreen />);

    expect(screen.getByTestId(NOTICE_ID)).toBeTruthy();
    expect(screen.getByText(/handoff\.measureRequestLoginNotice/)).toBeTruthy();
    expect(screen.getByTestId(CANCEL_ID)).toBeTruthy();
    expect(screen.getByText(/handoff\.cancelAndReturn/)).toBeTruthy();
  });

  it("要求があっても「ログイン」とログインの手段は出たまま", async () => {
    saveMeasureRequest(REQUEST);
    const screen = await render(<GetStartedScreen />);
    expect(screen.getByTestId(LOGIN_LINK_ID)).toBeTruthy();
    expect(screen.getByText("auth.getStarted.withGoogle")).toBeTruthy();
  });

  it("要求が無ければ1行もキャンセルも出ない", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
    expect(screen.queryByText(/handoff\.cancelAndReturn/)).toBeNull();
  });

  it("「キャンセルして戻る」で要求を消し、returnUrl を開く。1行とキャンセルは消える", async () => {
    saveMeasureRequest(REQUEST);
    const screen = await render(<GetStartedScreen />);

    await fireEvent.press(screen.getByTestId(CANCEL_ID));

    expect(getMeasureRequest()).toBeNull();
    expect(openURL.mock.calls.map((c) => c[0])).toEqual([RETURN_URL]);
    await waitFor(() => expect(screen.queryByTestId(NOTICE_ID)).toBeNull());
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
    // キャンセルはログイン画面へ進まない
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("get-started を表示中に measure が届いたら (起動中の url イベント)、その場で1行が出る", async () => {
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();

    await act(async () => {
      saveMeasureRequest(REQUEST);
    });

    expect(screen.getByTestId(NOTICE_ID)).toBeTruthy();
  });

  it("境界: 未ログインで measure を2回受けたら、キャンセルは後の要求の returnUrl を開く", async () => {
    const NEW_ID = "11111111-2222-4333-8444-555555555555";
    const NEW_RETURN_URL = `swimhub://timer-result/${NEW_ID}`;
    saveMeasureRequest(REQUEST);
    saveMeasureRequest({ requestId: NEW_ID, distance: null, returnUrl: NEW_RETURN_URL });
    const screen = await render(<GetStartedScreen />);

    await fireEvent.press(screen.getByTestId(CANCEL_ID));

    expect(openURL.mock.calls.map((c) => c[0])).toEqual([NEW_RETURN_URL]);
    expect(getMeasureRequest()).toBeNull();
  });

  it("境界: 24 時間を過ぎた要求では1行を出さない", async () => {
    const T0 = new Date("2026-12-07T09:00:00+09:00").getTime();
    jest.useFakeTimers({ now: T0 });
    saveMeasureRequest(REQUEST);
    jest.setSystemTime(T0 + MEASURE_REQUEST_TTL_MS + 1000);

    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByTestId(NOTICE_ID)).toBeNull();
    expect(screen.queryByTestId(CANCEL_ID)).toBeNull();
  });

  it("境界: SwimHub が開けなくても (openURL 失敗) 要求は消え、クラッシュしない", async () => {
    openURL.mockRejectedValue(new Error("No app to open URL"));
    saveMeasureRequest(REQUEST);
    const screen = await render(<GetStartedScreen />);

    await fireEvent.press(screen.getByTestId(CANCEL_ID));

    expect(getMeasureRequest()).toBeNull();
    await waitFor(() => expect(screen.queryByTestId(NOTICE_ID)).toBeNull());
  });
});

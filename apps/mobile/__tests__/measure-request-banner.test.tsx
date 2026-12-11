/**
 * timer-handoff Contract B6 — 計測要求があるときのホームのバナー (条件 34)。
 * 「SwimHub から計測中・キャンセルして戻る」。キャンセル = 要求を消して returnUrl を開く。
 * トラック1 (ゲスト廃止) 成功条件 6: 未ログインで受けた要求は、ログイン後にホームのバナーで出る
 * (ホームはログイン中にしか開けない。未ログインの間の1行とキャンセルは get-started.test.tsx)。
 * エディタのバナーは editor-steps.test.tsx に書いてある。
 */
import React from "react";
import { Linking } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import ImportScreen from "../app/(app)/index";
import {
  saveMeasureRequest,
  getMeasureRequest,
  clearMeasureRequest,
} from "../stores/measure-request-store";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useNavigationContainerRef: () => ({ isReady: () => false, getRootState: () => undefined }),
}));
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "swimmer@example.com" },
    isAuthenticated: true,
    loading: false,
    subscription: null,
    subscriptionResolved: true,
  }),
}));

const ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const RETURN_URL = `swimhub://timer-result/${ID}`;
let openURL: jest.SpyInstance;

beforeEach(() => {
  clearMeasureRequest();
  openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
});
afterEach(() => openURL.mockRestore());

describe("ホームの計測要求バナー (条件 34)", () => {
  it("要求があるとき「SwimHub から計測中」と「キャンセルして戻る」が出る (未ログインで受けた要求もログイン後に出る)", async () => {
    saveMeasureRequest({ requestId: ID, distance: 100, returnUrl: RETURN_URL });
    const screen = await render(<ImportScreen />);
    expect(screen.getByText("handoff.measuringForSwimHub")).toBeTruthy();
    expect(screen.getByText("handoff.cancelAndReturn")).toBeTruthy();
  });

  it("要求が無ければ出ない", async () => {
    const screen = await render(<ImportScreen />);
    expect(screen.queryByText("handoff.measuringForSwimHub")).toBeNull();
  });

  it("キャンセルで要求を消して returnUrl を開き、バナーが消える", async () => {
    saveMeasureRequest({ requestId: ID, distance: null, returnUrl: RETURN_URL });
    const screen = await render(<ImportScreen />);

    await fireEvent.press(screen.getByText("handoff.cancelAndReturn"));

    expect(getMeasureRequest()).toBeNull();
    expect(openURL).toHaveBeenCalledWith(RETURN_URL);
    await waitFor(() => expect(screen.queryByText("handoff.measuringForSwimHub")).toBeNull());
  });
});

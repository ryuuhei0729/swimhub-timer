/**
 * timer-handoff Contract B6 — 計測要求があるときのホームのバナー (条件 34)。
 * 「SwimHub から計測中・キャンセルして戻る」。キャンセル = 要求を消して returnUrl を開く。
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
}));
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({ user: null, guestMode: true, isAuthenticated: false, loading: false }),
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
  it("要求があるとき「SwimHub から計測中」と「キャンセルして戻る」が出る (ゲストでも)", async () => {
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

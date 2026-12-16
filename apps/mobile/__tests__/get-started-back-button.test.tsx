/**
 * get-started の戻るボタン: 起動直後 (AuthGate の replace で来て戻り先が無い) は出さず、
 * アカウント画面などから push で来たときだけ出す。
 */
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import GetStartedScreen from "../app/(auth)/get-started";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockBack = jest.fn();
let mockCanGoBack = false;
jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    replace: jest.fn(),
    push: jest.fn(),
    canGoBack: () => mockCanGoBack,
  }),
}));

jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({ continueAsGuest: jest.fn() }),
}));
jest.mock("../hooks/useGoogleAuth", () => ({
  useGoogleAuth: () => ({
    signInWithGoogle: jest.fn(),
    loading: false,
    error: null,
    clearError: jest.fn(),
  }),
}));
jest.mock("../hooks/useAppleAuth", () => ({
  useAppleAuth: () => ({
    signInWithApple: jest.fn(),
    loading: false,
    error: null,
    clearError: jest.fn(),
    isAvailable: false,
  }),
}));

describe("GetStartedScreen の戻るボタン", () => {
  it("戻り先が無い (起動直後) ときは表示しない", async () => {
    mockCanGoBack = false;
    const screen = await render(<GetStartedScreen />);
    expect(screen.queryByLabelText("common.back")).toBeNull();
  });

  it("戻り先があるときは表示し、押すと前の画面に戻る", async () => {
    mockCanGoBack = true;
    const screen = await render(<GetStartedScreen />);
    await fireEvent.press(screen.getByLabelText("common.back"));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

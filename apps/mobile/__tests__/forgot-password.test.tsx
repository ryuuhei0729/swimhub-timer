/**
 * パスワード再設定メールの画面 (app/(auth)/forgot-password.tsx) — ログインと新規登録の入口を1画面にまとめる
 * Sprint Contract (swim-hub/docs/specs/auth-entry.md) の T mobile。
 *   3 章「付け替える参照」: forgot-password の戻り先はメール画面 (/(auth)/email)。消す email-login へは行かない
 *   成功条件 17: mobile のパスワード再設定が今と同じに動く (登録の有無にかかわらず同じ案内を出す)
 *
 * 再設定メールの送信そのもの (sendPasswordResetEmail の戻り値・redirectTo) は useEmailAuth.test.ts で確かめている。
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { authHarness, navigatedTo, resetAuthHarness } from "./authScreenHarness";
import ForgotPasswordScreen from "../app/(auth)/forgot-password";

beforeEach(() => {
  resetAuthHarness();
});

async function sendFor(email: string) {
  await render(<ForgotPasswordScreen />);
  await fireEvent.changeText(screen.getByLabelText("auth.email"), email);
  await fireEvent.press(screen.getByLabelText("auth.forgotPassword.submit"));
  await waitFor(() => expect(screen.getByText("auth.forgotPassword.successMessage")).toBeTruthy());
}

describe("送った後の「ログイン画面に戻る」はメール画面へ戻る", () => {
  it("押すとメール画面 (/(auth)/email) へ戻り、消した email-login へは行かない", async () => {
    await sendFor("swimmer@example.com");
    await fireEvent.press(screen.getByLabelText("auth.backToLogin"));

    const destinations = navigatedTo();
    expect(destinations.filter((d) => /email-login|email-signup|login-method/.test(d))).toEqual([]);
    // forgot-password はメール画面から push で来ているので back で戻ってもよい
    const backToEmail =
      destinations.includes("/(auth)/email") || authHarness.router.back.mock.calls.length === 1;
    expect(backToEmail).toBe(true);
  });
});

describe("成功条件 17: 再設定は今と同じに動く", () => {
  it("送ると resetPasswordForEmail に前後の空白を除いたメールを渡す", async () => {
    await sendFor("  swimmer@example.com  ");
    expect(authHarness.supabaseAuth.resetPasswordForEmail).toHaveBeenCalledWith("swimmer@example.com", {
      redirectTo: "swimhubtimer://auth/callback",
    });
  });

  it("送信が失敗しても (登録の無いメール・通信エラー)、送れたときと同じ案内を出す", async () => {
    authHarness.supabaseAuth.resetPasswordForEmail.mockRejectedValue(new Error("network error"));
    await sendFor("nobody@example.com");
    expect(screen.queryByText(/auth\.errors\./)).toBeNull();
  });

  it("空入力: メールが空白だけなら送らない", async () => {
    await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(screen.getByLabelText("auth.email"), "   ");
    await fireEvent.press(screen.getByLabelText("auth.forgotPassword.submit"));
    expect(authHarness.supabaseAuth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(screen.queryByText("auth.forgotPassword.successMessage")).toBeNull();
  });
});

/**
 * timer-handoff Contract B4 / B7 — SwimHub からの計測要求 (`measure`) のストア。
 *  - B4: MMKV に保存し、24 時間有効
 *  - B7 / 条件 34: 消すのは送信成功・キャンセル・サインアウト・24 時間。`clearVideo` / `reset` では消さない
 *
 * 送信成功・キャンセルで消えることは画面のテスト (export-handoff-flow / measure-request-banner) で確かめる。
 */
import React from "react";
import { Text } from "react-native";
import { act, render } from "@testing-library/react-native";
import {
  saveMeasureRequest,
  getMeasureRequest,
  clearMeasureRequest,
  useMeasureRequest,
  MEASURE_REQUEST_TTL_MS,
} from "../stores/measure-request-store";
import { useEditorStore } from "../stores/editor-store";
import { AuthProvider, useAuth } from "../contexts/AuthProvider";

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: { signOut: jest.fn(async () => ({ error: null })) },
    // F7: AuthProvider が保護者かを判定する (is_guardian_account)。保護者でないと答える
    rpc: jest.fn(async () => ({ data: false, error: null })),
    from: jest.fn(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    })),
  },
  clearMmkvCaches: jest.fn(),
}));

jest.mock("../lib/revenucat", () => ({
  initRevenueCat: jest.fn(),
  loginRevenueCat: jest.fn(),
  logoutRevenueCat: jest.fn(async () => {}),
  addCustomerInfoUpdateListener: jest.fn(() => () => {}),
}));

jest.mock("@swimhub-timer/shared/hooks", () => ({
  useAuthState: () => ({
    user: { id: "user-1", email: "a@example.com" },
    session: { access_token: "t" },
    loading: false,
  }),
}));

const ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const REQUEST = {
  requestId: ID,
  distance: 100,
  returnUrl: `swimhub://timer-result/${ID}`,
};
const T0 = new Date("2026-12-06T09:00:00+09:00").getTime();

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  clearMeasureRequest();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("寿命 (24 時間)", () => {
  it("保存した要求を読み出せる", () => {
    saveMeasureRequest(REQUEST);
    expect(getMeasureRequest()).toEqual(REQUEST);
  });

  it("TTL は 24 時間", () => {
    expect(MEASURE_REQUEST_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("24 時間以内なら残っている", () => {
    saveMeasureRequest(REQUEST);
    jest.setSystemTime(T0 + MEASURE_REQUEST_TTL_MS - 1000);
    expect(getMeasureRequest()).toEqual(REQUEST);
  });

  it("24 時間を過ぎたら無い (null)", () => {
    saveMeasureRequest(REQUEST);
    jest.setSystemTime(T0 + MEASURE_REQUEST_TTL_MS + 1000);
    expect(getMeasureRequest()).toBeNull();
  });

  it("要求がある間に新しい要求が来たら、新しい方で上書きする (v1.1 §7)", () => {
    const NEW_ID = "11111111-2222-4333-8444-555555555555";
    saveMeasureRequest(REQUEST);
    const newer = { requestId: NEW_ID, distance: null, returnUrl: `swimhub://timer-result/${NEW_ID}` };
    saveMeasureRequest(newer);
    expect(getMeasureRequest()).toEqual(newer);
  });

  it("上書きした要求の 24 時間は、上書きした時点から数える", () => {
    saveMeasureRequest(REQUEST);
    jest.setSystemTime(T0 + 20 * 60 * 60 * 1000);
    saveMeasureRequest({ ...REQUEST, distance: 50 });
    jest.setSystemTime(T0 + MEASURE_REQUEST_TTL_MS + 1000);
    expect(getMeasureRequest()).toEqual({ ...REQUEST, distance: 50 });
  });

  it("clearMeasureRequest で消える", () => {
    saveMeasureRequest(REQUEST);
    clearMeasureRequest();
    expect(getMeasureRequest()).toBeNull();
  });
});

describe("useMeasureRequest は保存・削除に追従して再描画される", () => {
  function Probe() {
    const req = useMeasureRequest();
    return <Text testID="probe">{req ? req.requestId : "none"}</Text>;
  }

  it("保存 → 表示、削除 → 消える", async () => {
    const screen = await render(<Probe />);
    expect(screen.getByTestId("probe").props.children).toBe("none");
    await act(async () => {
      saveMeasureRequest(REQUEST);
    });
    expect(screen.getByTestId("probe").props.children).toBe(ID);
    await act(async () => {
      clearMeasureRequest();
    });
    expect(screen.getByTestId("probe").props.children).toBe("none");
  });
});

describe("条件 34: editor の clearVideo / reset では消えない", () => {
  it("clearVideo の後も残る", () => {
    saveMeasureRequest(REQUEST);
    useEditorStore.getState().clearVideo();
    expect(getMeasureRequest()).toEqual(REQUEST);
  });

  it("reset の後も残る", () => {
    saveMeasureRequest(REQUEST);
    useEditorStore.getState().reset();
    expect(getMeasureRequest()).toEqual(REQUEST);
  });
});

describe("条件 34: サインアウトで消える (AuthProvider.signOut)", () => {
  it("signOut の後は要求が無い", async () => {
    let signOut: (() => Promise<unknown>) | null = null;
    function Capture() {
      signOut = useAuth().signOut;
      return null;
    }
    await render(
      <AuthProvider>
        <Capture />
      </AuthProvider>,
    );
    saveMeasureRequest(REQUEST);

    await act(async () => {
      await signOut!();
    });

    expect(getMeasureRequest()).toBeNull();
  });
});

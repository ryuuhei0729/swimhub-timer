import React from "react";
import { act, render, fireEvent } from "@testing-library/react-native";
import { TextInput } from "react-native";
import { MarkAssignPanel } from "../components/splits/MarkAssignPanel";
import { useEditorStore } from "../stores/editor-store";
import { createCapturedMarks } from "../lib/capture/captured-marks";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));

let mockAuth: {
  subscription: { plan: string; status: string | null } | null;
  subscriptionResolved: boolean;
} = {
  subscription: { plan: "premium", status: "active" },
  subscriptionResolved: true,
};
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => mockAuth,
}));

function seed(times: number[]) {
  const store = useEditorStore.getState();
  store.reset();
  store.setStartTime(2);
  store.setCapturedMarks(createCapturedMarks(times));
}

describe("MarkAssignPanel", () => {
  beforeEach(() => {
    mockAuth = { subscription: { plan: "premium", status: "active" }, subscriptionResolved: true };
    mockPush.mockClear();
  });

  it("labels the last time as the finish", async () => {
    seed([32, 64, 97]);
    const { getByText } = await render(<MarkAssignPanel />);
    expect(getByText("markAssign.goal")).toBeTruthy();
  });

  it("bulk-assign + confirm finishes the race", async () => {
    seed([32, 64, 97]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    await fireEvent.press(getByTestId("mark-confirm"));

    const s = useEditorStore.getState();
    expect(s.isFinished).toBe(true);
    expect(s.raceDistance).toBe(150);
    expect(s.splitTimes.map((x) => x.distance)).toEqual([50, 100, 150]);
  });

  it("typed distances are used, and a missing one blocks confirm with an error", async () => {
    seed([32, 64]);
    const { getByTestId, queryByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.changeText(getByTestId("mark-distance-0"), "50");
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(false);
    expect(queryByTestId("mark-error")).toBeTruthy();

    await fireEvent.changeText(getByTestId("mark-distance-1"), "100");
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(true);
    expect(useEditorStore.getState().finishTime).toBe(62);
  });

  it("free plan: three laps + finish is within the limit", async () => {
    mockAuth = { subscription: { plan: "free", status: null }, subscriptionResolved: true }; // free: 3 splits max
    seed([32, 64, 97, 130]); // 3 laps + finish (200m)
    const { getByTestId, queryByText } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    expect(queryByText("markAssign.limitExceeded")).toBeNull();
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(true);
  });

  it("free plan: a fourth lap disables confirm and links to the paywall", async () => {
    mockAuth = { subscription: { plan: "free", status: null }, subscriptionResolved: true };
    seed([32, 64, 97, 130, 163]); // 4 laps + finish (250m)
    const { getByTestId, getByText } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(false);

    await fireEvent.press(getByText("markAssign.limitExceeded"));
    expect(mockPush).toHaveBeenCalledWith("/(app)/paywall");
  });

  it("lapsed Premium (plan premium, status past_due) gets the free limit", async () => {
    mockAuth = {
      subscription: { plan: "premium", status: "past_due" },
      subscriptionResolved: true,
    };
    seed([32, 64, 97, 130, 163]); // 4 laps + finish
    const { getByTestId, getByText } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(false);
    await fireEvent.press(getByText("markAssign.limitExceeded"));
    expect(mockPush).toHaveBeenCalledWith("/(app)/paywall");
  });

  it("does not apply the free limit before the subscription is known", async () => {
    // A Premium user whose subscription is still loading (or failed to load)
    // must not be locked to the free limit.
    mockAuth = { subscription: null, subscriptionResolved: false };
    seed([32, 64, 97, 130, 163]); // 4 laps + finish
    const { getByTestId, queryByText } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    expect(queryByText("markAssign.limitExceeded")).toBeNull();
    await fireEvent.press(getByTestId("mark-confirm"));
    expect(useEditorStore.getState().isFinished).toBe(true);
  });

  it("selecting a time seeks the video but shows no ±0.1 / ±0.01 or set-to-playhead tools", async () => {
    seed([32, 64]);
    const { queryByText, queryByTestId, getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent(getByTestId("mark-distance-0"), "focus");
    expect(useEditorStore.getState().pendingVideoSeek).toBeCloseTo(32);
    for (const label of ["-0.1", "-0.01", "+0.01", "+0.1"]) {
      expect(queryByText(label)).toBeNull();
    }
    expect(queryByTestId("mark-set-current-0")).toBeNull();
  });

  it("the delete button is on every card without selecting it first", async () => {
    seed([32, 64]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-delete-0"));
    expect(useEditorStore.getState().capturedMarks!.map((m) => m.videoTime)).toEqual([64]);
  });
});

describe("MarkAssignPanel distance −/+ and keyboard Next", () => {
  beforeEach(() => {
    mockAuth = { subscription: { plan: "premium", status: "active" }, subscriptionResolved: true };
  });

  const distances = () => useEditorStore.getState().capturedMarks!.map((m) => m.distance);

  it("+/− jump to the next/previous 25 m boundary", async () => {
    seed([32, 64]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.changeText(getByTestId("mark-distance-0"), "30");
    await fireEvent.press(getByTestId("mark-distance-inc-0"));
    expect(distances()[0]).toBe(50);
    expect(getByTestId("mark-distance-0").props.value).toBe("50"); // typed draft replaced
    await fireEvent.press(getByTestId("mark-distance-dec-0"));
    await fireEvent.press(getByTestId("mark-distance-dec-0"));
    expect(distances()[0]).toBe(25); // 50 → 25 → stays 25
  });

  it("empty field: previous mark's distance + 25 (or 25 when there is none)", async () => {
    seed([32, 64, 97]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-distance-dec-0")); // nothing above → 25
    expect(distances()[0]).toBe(25);
    await fireEvent.changeText(getByTestId("mark-distance-0"), "50");
    await fireEvent.press(getByTestId("mark-distance-inc-1")); // above is 50 → 75
    expect(distances()[1]).toBe(75);
  });

  it("keyboard toolbar: Next on every field but the last (Done), and Next focuses the following field", async () => {
    seed([32, 64]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    const first = getByTestId("mark-distance-0");
    const last = getByTestId("mark-distance-1");
    // iOS adds the toolbar button for a number pad when returnKeyType is set.
    expect(first.props.returnKeyType).toBe("next");
    expect(first.props.inputAccessoryViewButtonLabel).toBe("markAssign.next");
    expect(first.props.submitBehavior).toBe("submit"); // keyboard stays up while moving on
    expect(first.props.inputAccessoryViewID).toBeUndefined(); // a custom ID suppresses it
    expect(last.props.inputAccessoryViewButtonLabel).toBe("markAssign.done");
    expect(last.props.submitBehavior).toBe("blurAndSubmit");

    // RN's jest TextInput mock shares one focus jest.fn on its prototype;
    // mock.contexts tells which field it was called on.
    const focus = (TextInput as unknown as { prototype: { focus: jest.Mock } }).prototype.focus;
    focus.mockClear();
    await fireEvent(first, "submitEditing");
    expect(focus).toHaveBeenCalledTimes(1);
    expect((focus.mock.contexts[0] as { props: { testID: string } }).props.testID).toBe(
      "mark-distance-1",
    );
    expect(useEditorStore.getState().pendingVideoSeek).toBe(64); // seeks to that row too
  });

  it("− is disabled at 25 m", async () => {
    seed([32]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    expect(getByTestId("mark-distance-dec-0")).not.toBeDisabled(); // empty: fills 25
    await fireEvent.press(getByTestId("mark-distance-inc-0"));
    expect(getByTestId("mark-distance-dec-0")).toBeDisabled();
  });
});

describe("MarkAssignPanel with no times yet (e.g. an imported video)", () => {
  beforeEach(() => {
    mockAuth = { subscription: { plan: "premium", status: "active" }, subscriptionResolved: true };
  });

  it("explains how to add times and hides bulk fill / confirm", async () => {
    seed([]);
    const { getByText, queryByTestId } = await render(<MarkAssignPanel />);
    expect(getByText("markAssign.emptyHint")).toBeTruthy();
    expect(queryByTestId("mark-bulk-50")).toBeNull();
    expect(queryByTestId("mark-confirm")).toBeNull();
  });

  it("times added at the playhead go through the same assignment and confirm", async () => {
    seed([]);
    useEditorStore.getState().addCapturedMark(30);
    useEditorStore.getState().addCapturedMark(61);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-bulk-50"));
    await fireEvent.press(getByTestId("mark-confirm"));
    const s = useEditorStore.getState();
    expect(s.isFinished).toBe(true);
    expect(s.splitTimes.map((x) => [x.distance, x.time])).toEqual([
      [50, 28],
      [100, 59],
    ]);
  });
});

describe("MarkAssignPanel memo", () => {
  beforeEach(() => {
    mockAuth = { subscription: { plan: "premium", status: "active" }, subscriptionResolved: true };
  });

  it("the memo is folded into a '+ memo' link until tapped", async () => {
    seed([32, 64]);
    const { getByTestId, queryByTestId, getAllByText } = await render(<MarkAssignPanel />);
    expect(queryByTestId("mark-memo-0")).toBeNull();
    expect(getAllByText("markAssign.addMemo")).toHaveLength(2);
    await fireEvent(getByTestId("mark-distance-0"), "focus"); // selecting alone doesn't open it
    expect(queryByTestId("mark-memo-0")).toBeNull();
    await fireEvent.press(getByTestId("mark-memo-toggle-0"));
    expect(getByTestId("mark-memo-0")).toBeTruthy();
    expect(queryByTestId("mark-memo-toggle-0")).toBeNull();
  });

  it("deleting a card keeps another card's open memo on that same card", async () => {
    seed([32, 64, 97]);
    const { getByTestId, queryByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-memo-toggle-1"));
    await fireEvent.press(getByTestId("mark-delete-0")); // the 64 s card moves up to index 0
    expect(getByTestId("mark-memo-0")).toBeTruthy();
    expect(queryByTestId("mark-memo-1")).toBeNull();
    await fireEvent.changeText(getByTestId("mark-memo-0"), "ここ");
    expect(useEditorStore.getState().capturedMarks!.map((m) => m.memo)).toEqual(["ここ", ""]);
  });

  it("deleting the card whose memo is open closes it", async () => {
    seed([32, 64]);
    const { getByTestId, queryByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-memo-toggle-0"));
    await fireEvent.press(getByTestId("mark-delete-0"));
    expect(queryByTestId("mark-memo-0")).toBeNull();
    expect(getByTestId("mark-memo-toggle-0")).toBeTruthy();
  });

  it("a written memo shows in place of the link once the field closes", async () => {
    seed([32, 64]);
    const { getByTestId, getByText, queryByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-memo-toggle-0"));
    await fireEvent.changeText(getByTestId("mark-memo-0"), "ドルフィン5回");
    await fireEvent(getByTestId("mark-memo-0"), "blur");
    expect(queryByTestId("mark-memo-0")).toBeNull();
    expect(getByText("ドルフィン5回")).toBeTruthy();
  });

  it("memos are carried into the confirmed splits (and the finish memo)", async () => {
    seed([32, 64]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.press(getByTestId("mark-memo-toggle-0"));
    await fireEvent.changeText(getByTestId("mark-memo-0"), "ドルフィン5回");
    await fireEvent.press(getByTestId("mark-memo-toggle-1"));
    await fireEvent.changeText(getByTestId("mark-memo-1"), " ラスト ");
    await fireEvent.press(getByTestId("mark-bulk-50"));
    await fireEvent.press(getByTestId("mark-confirm"));
    const s = useEditorStore.getState();
    expect(s.splitTimes.map((x) => x.memo)).toEqual(["ドルフィン5回", "ラスト"]);
    expect(s.finishMemo).toBe("ラスト");
  });
});

// timer-handoff Contract B5 / 条件 35: SwimHub からの計測要求に distance があれば、レース距離
// (最後のマーク = ゴールの距離) の初期値に使う。カメラ計測 (setCapturedMarks) と、読み込んだ動画に
// 再生位置で足す (addCapturedMark) の両方の入口で確かめる。
// 実装前でも既存のテストが落ちないよう、新しいストアはこの describe の中でだけ読み込む。
describe("計測要求の distance をレース距離の初期値にする (条件 35)", () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const measureStore = () =>
    require("../stores/measure-request-store") as typeof import("../stores/measure-request-store");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";

  beforeEach(() => {
    mockAuth = { subscription: { plan: "premium", status: "active" }, subscriptionResolved: true };
    measureStore().saveMeasureRequest({
      requestId: REQUEST_ID,
      distance: 200,
      returnUrl: `swimhub://timer-result/${REQUEST_ID}`,
    });
  });
  afterEach(() => measureStore().clearMeasureRequest());

  it("カメラ計測: ゴールの距離欄に distance が入り、途中だけ入力すれば確定できる", async () => {
    seed([32, 64, 97]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    expect(getByTestId("mark-distance-2").props.value).toBe("200");

    await fireEvent.changeText(getByTestId("mark-distance-0"), "50");
    await fireEvent.changeText(getByTestId("mark-distance-1"), "100");
    await fireEvent.press(getByTestId("mark-confirm"));

    const s = useEditorStore.getState();
    expect(s.isFinished).toBe(true);
    expect(s.raceDistance).toBe(200);
  });

  /** マークの [動画時刻, 距離] (時刻順) */
  const marksNow = () =>
    useEditorStore.getState().capturedMarks.map((m) => [m.videoTime, m.distance] as const);

  it("読み込んだ動画: マークを足すたびに初期値は最後のマークだけに入り、最後でなくなったマークは未入力に戻る", () => {
    const store = useEditorStore.getState();
    store.reset();
    store.setStartTime(2);

    store.addCapturedMark(32);
    expect(marksNow()).toEqual([[32, 200]]);
    store.addCapturedMark(64);
    expect(marksNow()).toEqual([
      [32, null],
      [64, 200],
    ]);
    store.addCapturedMark(97);
    expect(marksNow()).toEqual([
      [32, null],
      [64, null],
      [97, 200],
    ]);
  });

  it("読み込んだ動画: 途中のマークに距離を入れるだけで確定でき、レース距離は distance", async () => {
    const store = useEditorStore.getState();
    store.reset();
    store.setStartTime(2);
    store.addCapturedMark(32);
    store.addCapturedMark(64);
    store.addCapturedMark(97);
    const { getByTestId } = await render(<MarkAssignPanel />);

    expect(getByTestId("mark-distance-0").props.value).toBe("");
    expect(getByTestId("mark-distance-1").props.value).toBe("");
    expect(getByTestId("mark-distance-2").props.value).toBe("200");
    await fireEvent.changeText(getByTestId("mark-distance-0"), "50");
    await fireEvent.changeText(getByTestId("mark-distance-1"), "100");
    await fireEvent.press(getByTestId("mark-confirm"));

    const s = useEditorStore.getState();
    expect(s.isFinished).toBe(true);
    expect(s.raceDistance).toBe(200);
  });

  it("後のマークを足しても、途中のマークに手で入れた距離は消さない", () => {
    const store = useEditorStore.getState();
    store.reset();
    store.setStartTime(2);
    store.addCapturedMark(32);
    const first = useEditorStore.getState().capturedMarks[0]!;
    store.setCapturedMarkDistance(first.id, 50);

    store.addCapturedMark(64);
    expect(marksNow()).toEqual([
      [32, 50],
      [64, 200],
    ]);
  });

  it("初期値と同じ値を手で入れた場合も、手入力として扱って消さない", () => {
    const store = useEditorStore.getState();
    store.reset();
    store.setStartTime(2);
    store.addCapturedMark(32); // 初期値 200 が入る
    const first = useEditorStore.getState().capturedMarks[0]!;
    store.setCapturedMarkDistance(first.id, 200); // 利用者が 200 と入力し直した

    store.addCapturedMark(64);
    expect(marksNow()).toEqual([
      [32, 200],
      [64, 200],
    ]);
  });

  it("カメラ計測: まとめて入ったマークでも、初期値はゴールだけ", () => {
    seed([32, 64, 97]);
    expect(marksNow()).toEqual([
      [32, null],
      [64, null],
      [97, 200],
    ]);
  });

  it("ゴールに入力した距離は、後からマークを足しても初期値で上書きしない", async () => {
    seed([32, 97]);
    const { getByTestId } = await render(<MarkAssignPanel />);
    await fireEvent.changeText(getByTestId("mark-distance-0"), "50");
    await fireEvent.changeText(getByTestId("mark-distance-1"), "150");

    // ゴールより前の時刻にマークを足す (ゴールは 97s のまま最後)
    await act(async () => {
      useEditorStore.getState().addCapturedMark(64);
    });
    await fireEvent.changeText(getByTestId("mark-distance-1"), "100");
    await fireEvent.press(getByTestId("mark-confirm"));

    expect(useEditorStore.getState().raceDistance).toBe(150);
  });
});

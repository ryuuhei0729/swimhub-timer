/**
 * The editor is a strict two-step flow (start → splits) with no tabs: the
 * banner says which step is current, and the only way back to the start is
 * the explicit "fix start" action.
 */
import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";
import EditorScreen from "../app/(app)/editor";
import { useEditorStore } from "../stores/editor-store";
import { Linking } from "react-native";

const mockT = (key: string) => key;
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: mockT }),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));

jest.mock("../lib/audio/extractor", () => ({
  extractAudioFromVideo: () =>
    Promise.resolve({ pcmData: new Float32Array(10), sampleRate: 10, duration: 1 }),
  generateWaveformData: () => new Float32Array(10),
}));
jest.mock("../lib/audio/signal-detector", () => ({ detectStartSignal: () => null }));
jest.mock("../components/audio/WaveformDisplay", () => {
  const { View } = jest.requireActual("react-native");
  return { WaveformDisplay: () => <View testID="waveform" /> };
});
jest.mock("../components/video/VideoPlayer", () => ({ VideoPlayer: () => null }));
jest.mock("../components/splits/MarkAssignPanel", () => {
  const { View } = jest.requireActual("react-native");
  return { MarkAssignPanel: () => <View testID="mark-assign-panel" /> };
});
jest.mock("../components/splits/SplitsPanel", () => ({ SplitsPanel: () => null }));
jest.mock("../components/splits/AddMarkAtPlayheadBar", () => ({
  AddMarkAtPlayheadBar: () => null,
}));

beforeEach(() => {
  const s = useEditorStore.getState();
  s.reset();
  s.setVideoUri("file:///v.mp4");
});

it("imported video: starts on step 1 with no way to jump to splits", async () => {
  const screen = await render(<EditorScreen />);
  expect(screen.getByTestId("step-banner-start")).toBeTruthy();
  expect(screen.getByText("editor.stepStartTitle")).toBeTruthy();
  expect(screen.queryByTestId("mark-assign-panel")).toBeNull();
  // Tapping the step label does nothing (it is not a tab).
  await fireEvent.press(screen.getByText("editor.tabSplits"));
  expect(screen.getByTestId("step-banner-start")).toBeTruthy();
});

it("confirming the start moves to step 2; fix start goes back and cancel returns", async () => {
  const screen = await render(<EditorScreen />);
  await act(async () => {
    useEditorStore.getState().setDetectedSignalTime(1.5);
  });
  await fireEvent.press(await screen.findByTestId("signal-confirm"));

  expect(screen.getByTestId("step-banner-splits")).toBeTruthy();
  expect(screen.getByText("editor.stepSplitsTitle")).toBeTruthy();
  expect(screen.getByTestId("mark-assign-panel")).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId("step-edit-start"));
  });
  expect(screen.getByTestId("step-banner-start")).toBeTruthy();
  // Opens directly in Change mode on the confirmed start.
  await waitFor(() => expect(screen.getByTestId("signal-cancel-change")).toBeTruthy());

  await fireEvent.press(screen.getByTestId("signal-cancel-change"));
  expect(screen.getByTestId("step-banner-splits")).toBeTruthy();
  expect(useEditorStore.getState().startTime).toBe(1.5);
});

it("camera capture (start already set) opens on step 2", async () => {
  useEditorStore.getState().setStartTime(2);
  const screen = await render(<EditorScreen />);
  expect(screen.getByTestId("step-banner-splits")).toBeTruthy();
});

it("neither step shows the ±0.1 / ±0.01 fine-tune tip", async () => {
  const screen = await render(<EditorScreen />);
  expect(screen.queryByTestId("step-tune-tip")).toBeNull();
  await act(async () => {
    useEditorStore.getState().setDetectedSignalTime(1.5);
  });
  await fireEvent.press(await screen.findByTestId("signal-confirm"));
  expect(screen.queryByTestId("step-tune-tip")).toBeNull();
});

// timer-handoff Contract B6 / 条件 34: SwimHub からの計測要求があるとき、エディタにも
// 「SwimHub から計測中・キャンセルして戻る」バナーを出す。キャンセル = 要求を消して returnUrl を開く。
// 実装前でも既存のテストが落ちないよう、新しいストアはこの describe の中でだけ読み込む。
describe("計測要求バナー (条件 34)", () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const measureStore = () =>
    require("../stores/measure-request-store") as typeof import("../stores/measure-request-store");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const saveMeasureRequest: typeof import("../stores/measure-request-store").saveMeasureRequest = (r) =>
    measureStore().saveMeasureRequest(r);
  const getMeasureRequest = () => measureStore().getMeasureRequest();
  const clearMeasureRequest = () => measureStore().clearMeasureRequest();
  const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
  const RETURN_URL = `swimhub://timer-result/${REQUEST_ID}`;
  let openURL: jest.SpyInstance;

  beforeEach(() => {
    clearMeasureRequest();
    openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  });
  afterEach(() => {
    clearMeasureRequest();
    openURL.mockRestore();
  });

  it("要求があるとき出て、キャンセルで要求を消して returnUrl を開く", async () => {
    saveMeasureRequest({ requestId: REQUEST_ID, distance: 100, returnUrl: RETURN_URL });
    const screen = await render(<EditorScreen />);
    expect(screen.getByText("handoff.measuringForSwimHub")).toBeTruthy();

    await fireEvent.press(screen.getByText("handoff.cancelAndReturn"));

    expect(getMeasureRequest()).toBeNull();
    expect(openURL).toHaveBeenCalledWith(RETURN_URL);
    await waitFor(() => expect(screen.queryByText("handoff.measuringForSwimHub")).toBeNull());
  });

  it("要求が無ければ出ない", async () => {
    const screen = await render(<EditorScreen />);
    expect(screen.queryByText("handoff.measuringForSwimHub")).toBeNull();
  });
});

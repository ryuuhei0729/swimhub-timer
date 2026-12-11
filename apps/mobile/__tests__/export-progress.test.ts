import {
  createExportProgressTracker,
  OVERLAY_RENDER_SHARE,
} from "../lib/video/export-progress";

function setup() {
  const values: number[] = [];
  const tracker = createExportProgressTracker((v) => values.push(v));
  return { values, tracker };
}

const isNonDecreasing = (values: number[]) =>
  values.every((v, i) => i === 0 || v >= (values[i - 1] ?? 0));

describe("createExportProgressTracker", () => {
  it("描画 → エンコードを通して値が下がらず、1 で終わる", () => {
    const { values, tracker } = setup();
    for (let i = 1; i <= 10; i++) tracker.overlay(i, 10);
    expect(values.at(-1)).toBeCloseTo(OVERLAY_RENDER_SHARE);

    tracker.startEncode();
    for (let i = 0; i <= 10; i++) tracker.encode(i / 10);

    expect(isNonDecreasing(values)).toBe(true);
    expect(values.at(-1)).toBe(1);
  });

  it("描画が無いときはエンコードが 0〜1 を全部使う", () => {
    const { values, tracker } = setup();
    tracker.startEncode();
    tracker.encode(0.5);
    expect(values.at(-1)).toBeCloseTo(0.5);
  });

  it("描画が途中で失敗しても、エンコードはその時点の値から続く", () => {
    const { values, tracker } = setup();
    tracker.overlay(5, 10);
    tracker.startEncode();
    tracker.encode(0);
    tracker.encode(0.5);
    expect(isNonDecreasing(values)).toBe(true);
    // 0.15 (描画の半分) から残り 0.85 の半分まで進む
    expect(values.at(-1)).toBeCloseTo(0.575);
  });

  it("SW 再試行で 0 から報告し直されても戻らない", () => {
    const { values, tracker } = setup();
    tracker.startEncode();
    tracker.encode(0.6);
    tracker.encode(0);
    tracker.encode(0.3);
    expect(values).toEqual([0.6]);
    tracker.encode(0.8);
    expect(values.at(-1)).toBeCloseTo(0.8);
  });

  it("動画の長さを超える時刻や total=0 を渡されても 0〜1 に収まる", () => {
    const { values, tracker } = setup();
    tracker.overlay(1, 0);
    tracker.startEncode();
    tracker.encode(1.7);
    tracker.encode(Number.NaN);
    expect(values).toEqual([1]);
  });
});

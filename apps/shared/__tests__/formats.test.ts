import { describe, expect, it } from "vitest";
import { formatTime, truncateToCentiseconds } from "../utils/stopwatch-formats";

describe("formatTime", () => {
  it("formats zero seconds", () => {
    expect(formatTime(0)).toBe("0.00");
  });

  it("formats seconds under 10", () => {
    expect(formatTime(5.25)).toBe("5.25");
  });

  it("formats seconds between 10 and 60", () => {
    expect(formatTime(30.5)).toBe("30.50");
  });

  it("formats exactly 60 seconds with minutes", () => {
    expect(formatTime(60)).toBe("1:00.00");
  });

  it("formats minutes and seconds", () => {
    expect(formatTime(65.2)).toBe("1:05.20");
  });

  it("formats 10+ minutes with padded minutes", () => {
    expect(formatTime(600)).toBe("10:00.00");
  });

  it("formats large times", () => {
    expect(formatTime(754.32)).toBe("12:34.32");
  });

  it("clamps negative values to zero", () => {
    expect(formatTime(-5)).toBe("0.00");
  });

  it("formats centiseconds correctly", () => {
    expect(formatTime(1.01)).toBe("1.01");
  });

  it("formats 59.99 seconds without minutes", () => {
    expect(formatTime(59.99)).toBe("59.99");
  });

  it("truncates sub-centisecond precision", () => {
    // 1.999 => Math.floor(199.9) = 199 centiseconds => 1.99
    expect(formatTime(1.999)).toBe("1.99");
  });
});

// SwimHub への受け渡し (timer-handoff Contract §1.1 / 条件 18・25): finish_time と split_time は
// 表示 (formatTime) と同じ epsilon 付きの切り捨てで 1/100 秒にそろえる。動画に焼き込まれた数字と
// 本体に保存される記録が一致しなければならない。
describe("truncateToCentiseconds", () => {
  it.each([
    // [計測値, 期待値]
    [83.456, 83.45], // 1/1000 秒の端数を切り捨て (四捨五入ではない)
    [2.55, 2.55], // 2.55 * 100 = 254.999… — 素朴な Math.floor(x * 100) / 100 だと 2.54 になる
    [4.35, 4.35], // 4.35 * 100 = 434.999… — 同上 (4.34 になってはいけない)
    [30.009, 30], // 30.00
    [60.001, 60], // 1:00.00
    [59.999, 59.99], // 繰り上げて 1:00.00 にしない
    [0.1 + 0.2, 0.3], // 0.30000000000000004
    [1.005, 1], // 1.00 (表示も 1.00)
  ])("%s → %s", (input, expected) => {
    expect(truncateToCentiseconds(input)).toBe(expected);
  });

  it.each([83.456, 2.55, 4.35, 30.009, 60.001, 59.999, 1.005, 754.329, 12.345])(
    "%s: 切り捨てた値の表示が元の値の表示と同じ",
    (input) => {
      expect(formatTime(truncateToCentiseconds(input))).toBe(formatTime(input));
    },
  );

  it("結果は 1/100 秒単位の値で、JSON にしたとき余計な桁が付かない", () => {
    for (const input of [83.456, 2.55, 4.35, 30.009, 0.1 + 0.2]) {
      const out = truncateToCentiseconds(input);
      // 浮動小数の誤差で 4.3499999… や 0.30000000000000004 のような値にならない
      expect(JSON.stringify(out)).toMatch(/^\d+(\.\d{1,2})?$/);
    }
  });
});

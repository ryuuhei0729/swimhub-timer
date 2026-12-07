/**
 * timer-handoff Contract §1.2 / B4 — `swimhubtimer://measure` のパーサ (条件 32)。
 *
 * `swimhubtimer://measure?requestId={uuid}&distance={number?}&returnUrl={encoded}`
 * timer は returnUrl が `swimhub://timer-result/{requestId}` と完全一致するときだけ要求を受け付ける。
 * 違えば要求ごと無視する (null)。
 *
 * parseMeasureUrl は純関数 (expo-linking の parse を使わない — jest では expo-constants の
 * マニフェストが無く例外になるため。rootLayoutAuthDeepLink.test.tsx の注記参照)。
 */
import { parseMeasureUrl } from "../lib/handoff/measure-url";

const ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";
const RETURN = `swimhub://timer-result/${ID}`;

function measureUrl(params: Record<string, string>): string {
  const q = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return `swimhubtimer://measure?${q}`;
}

describe("parseMeasureUrl: 受け付ける", () => {
  it("requestId・distance・returnUrl がそろった要求", () => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance: "100", returnUrl: RETURN }))).toEqual({
      requestId: ID,
      distance: 100,
      returnUrl: RETURN,
    });
  });

  it("distance は省略できる (null)", () => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, returnUrl: RETURN }))).toEqual({
      requestId: ID,
      distance: null,
      returnUrl: RETURN,
    });
  });

  it("distance は小数も受け付ける (12.5)", () => {
    expect(
      parseMeasureUrl(measureUrl({ requestId: ID, distance: "12.5", returnUrl: RETURN }))?.distance,
    ).toBe(12.5);
  });

  it("パラメータの順序に依存しない", () => {
    expect(
      parseMeasureUrl(measureUrl({ returnUrl: RETURN, distance: "50", requestId: ID })),
    ).toEqual({ requestId: ID, distance: 50, returnUrl: RETURN });
  });
});

describe("parseMeasureUrl: returnUrl が swimhub://timer-result/{requestId} と完全一致しなければ要求ごと無視", () => {
  it.each([
    ["auth/callback", "swimhub://auth/callback?code=abc"],
    ["https の URL", `https://swim-hub.app/timer-result/${ID}`],
    ["別の UUID", `swimhub://timer-result/${OTHER_ID}`],
    ["大文字小文字違い (UUID)", `swimhub://timer-result/${ID.toUpperCase()}`],
    ["大文字小文字違い (パス)", `swimhub://Timer-Result/${ID}`],
    ["別のスキーム", `swimhubtimer://timer-result/${ID}`],
    ["クエリ付き", `swimhub://timer-result/${ID}?x=1`],
    ["末尾スラッシュ", `swimhub://timer-result/${ID}/`],
    ["空文字", ""],
  ])("%s", (_label, returnUrl) => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance: "100", returnUrl }))).toBeNull();
  });

  it("returnUrl が無い", () => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance: "100" }))).toBeNull();
  });
});

describe("parseMeasureUrl: requestId・distance が不正なら要求ごと無視", () => {
  it("requestId が UUID でない (returnUrl はそれと一致していても)", () => {
    expect(
      parseMeasureUrl(
        measureUrl({ requestId: "not-a-uuid", returnUrl: "swimhub://timer-result/not-a-uuid" }),
      ),
    ).toBeNull();
  });

  it("requestId が無い", () => {
    expect(parseMeasureUrl(measureUrl({ returnUrl: RETURN }))).toBeNull();
  });

  it.each([["abc"], ["100m"], ["1e2x"]])("distance が数でない (%s)", (distance) => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance, returnUrl: RETURN }))).toBeNull();
  });
});

describe("parseMeasureUrl: measure 以外の URL は対象外", () => {
  it("swimhubtimer://auth/callback (既存の認証リンク) は null", () => {
    expect(
      parseMeasureUrl(
        `swimhubtimer://auth/callback?requestId=${ID}&returnUrl=${encodeURIComponent(RETURN)}`,
      ),
    ).toBeNull();
  });

  it("別アプリのスキーム (swimhub://measure) は null", () => {
    expect(
      parseMeasureUrl(`swimhub://measure?requestId=${ID}&returnUrl=${encodeURIComponent(RETURN)}`),
    ).toBeNull();
  });
});

// Contract v1.1 §7: distance は「無い・空 → null (要求は有効)」「数でない・0 以下 → 要求ごと無視」
describe("parseMeasureUrl: distance の境界 (v1.1 §7)", () => {
  it("空 (distance=) は null で、要求は有効", () => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance: "", returnUrl: RETURN }))).toEqual({
      requestId: ID,
      distance: null,
      returnUrl: RETURN,
    });
  });

  it.each([["0"], ["0.0"], ["-25"], ["-0.5"]])("0 以下 (%s) は要求ごと無視", (distance) => {
    expect(parseMeasureUrl(measureUrl({ requestId: ID, distance, returnUrl: RETURN }))).toBeNull();
  });

  it("0 より大きい最小の例 (0.5) は受け付ける", () => {
    expect(
      parseMeasureUrl(measureUrl({ requestId: ID, distance: "0.5", returnUrl: RETURN }))?.distance,
    ).toBe(0.5);
  });
});

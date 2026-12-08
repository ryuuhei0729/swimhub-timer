/**
 * Sprint Contract (expo-sdk58) S11 — render-offscreen が `File.write()` の完了を待ってから先へ進む
 *
 * expo-file-system 58 で `File.write()` は非同期になり Promise を返す (同期版は `writeSync()`)。
 * CHANGELOG: "`File.write()` is now asynchronous and returns a Promise." (#45992)
 * `create()` / `delete()` / `exists` は 58 でも同期のまま。
 *
 * write を await しないと、PNG が書き終わる前に URI が呼び出し元 (export.tsx) に返り、
 * FFmpeg が書きかけのファイルを overlay 入力として読む。連番 (renderTimerSequence) では、
 * 書き込みが終わる前に次のフレームへ進むと未完了の write とそのバイト列が最大
 * 数万フレーム分積み上がる (メモリ)。書き込み失敗も呼び出し元に届かず、
 * 書きかけの連番ディレクトリが掃除されない (Contract の Boundary Cases)。
 *
 * このファイルの expo-file-system モックは 58 の挙動に合わせ、write が「テストが resolve/reject
 * するまで終わらない Promise」を返す。Skia・フォント・描画関数は協力モジュールとしてモックし、
 * render-offscreen 自体は本物を動かす。
 */
import type { StopwatchConfig } from "@swimhub-timer/shared";
import {
  renderFinishSummaryPng,
  renderTimerFramePng,
  renderTimerSequence,
  renderWatermarkPng,
} from "../lib/overlay/render-offscreen";

// ---- expo-file-system (58 の非同期 write) ----

type PendingWrite = {
  name: string;
  content: unknown;
  resolve: () => void;
  reject: (e: Error) => void;
};

/** まだ完了していない write (古い順)。resolve/reject すると取り除かれる */
const mockPendingWrites: PendingWrite[] = [];
/** ファイル操作の順序 (create:<name> / write:start:<name> / write:done:<name> / write:fail:<name> / dir:create / dir:delete) */
const mockFsEvents: string[] = [];

jest.mock("expo-file-system", () => {
  const nameOf = (uri: string) => uri.split("/").pop() ?? uri;
  const uriOf = (parent: unknown, name?: string) => {
    const base = typeof parent === "string" ? parent : (parent as { uri: string }).uri;
    return name === undefined ? base : `${base.replace(/\/$/, "")}/${name}`;
  };

  class MockDirectory {
    uri: string;
    private created = false;
    constructor(parent: unknown, name?: string) {
      this.uri = uriOf(parent, name);
    }
    get exists() {
      return this.created;
    }
    create() {
      this.created = true;
      mockFsEvents.push("dir:create");
    }
    delete() {
      this.created = false;
      mockFsEvents.push("dir:delete");
    }
  }

  class MockFile {
    uri: string;
    constructor(parent: unknown, name?: string) {
      this.uri = uriOf(parent, name);
    }
    get exists() {
      return false;
    }
    create() {
      mockFsEvents.push(`create:${nameOf(this.uri)}`);
    }
    delete() {
      mockFsEvents.push(`delete:${nameOf(this.uri)}`);
    }
    write(content: unknown): Promise<void> {
      const name = nameOf(this.uri);
      mockFsEvents.push(`write:start:${name}`);
      return new Promise<void>((resolve, reject) => {
        const entry: PendingWrite = {
          name,
          content,
          resolve: () => {
            mockPendingWrites.splice(mockPendingWrites.indexOf(entry), 1);
            mockFsEvents.push(`write:done:${name}`);
            resolve();
          },
          reject: (e: Error) => {
            mockPendingWrites.splice(mockPendingWrites.indexOf(entry), 1);
            mockFsEvents.push(`write:fail:${name}`);
            reject(e);
          },
        };
        mockPendingWrites.push(entry);
      });
    }
    writeSync(): void {
      // Contract: 「SDK 58 の非同期 write に合わせる」。同期版で JS スレッドを止める実装は対象外
      throw new Error("render-offscreen は非同期の File.write() を await すること (writeSync は使わない)");
    }
  }

  return { File: MockFile, Directory: MockDirectory, Paths: { cache: "file:///mock/cache/" } };
});

// ---- 協力モジュール (描画は検証対象外) ----

/** encodeToBytes が返したバイト列 (呼ばれた順) */
const mockEncoded: Uint8Array[] = [];

jest.mock("@shopify/react-native-skia", () => {
  const makeSurface = () => ({
    getCanvas: () => ({
      clear: jest.fn(),
      save: jest.fn(),
      restore: jest.fn(),
      translate: jest.fn(),
    }),
    flush: jest.fn(),
    makeImageSnapshot: () => ({
      encodeToBytes: () => {
        const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, mockEncoded.length]);
        mockEncoded.push(bytes);
        return bytes;
      },
      dispose: jest.fn(),
    }),
    dispose: jest.fn(),
  });
  return {
    Skia: {
      Surface: { MakeOffscreen: jest.fn(() => makeSurface()) },
      Color: jest.fn(() => 0),
      Data: { fromURI: jest.fn(async () => ({})) },
      Image: { MakeImageFromEncoded: jest.fn(() => ({})) },
    },
  };
});

jest.mock("expo-asset", () => ({
  Asset: {
    fromModule: jest.fn(() => ({
      downloadAsync: jest.fn(async () => {}),
      localUri: "file:///mock/icon.png",
      uri: "file:///mock/icon.png",
    })),
  },
}));

jest.mock("../lib/overlay/fonts", () => ({
  loadOverlayTypefaces: jest.fn(async () => ({ mono: {}, sans: {} })),
  MOBILE_WATERMARK_OPTIONS: {},
}));

jest.mock("../lib/overlay/skia-context", () => ({
  SkiaOverlayContext: jest.fn(),
}));

jest.mock("../lib/overlay/stopwatch-card", () => ({
  cardRowsAt: jest.fn(() => []),
  cardMemoAt: jest.fn(() => null),
  drawStopwatchCard: jest.fn(),
  getStopwatchCardBand: jest.fn(() => ({ top: 800, bottom: 1000 })),
}));

jest.mock("@swimhub-timer/shared", () => ({
  drawFinishSummary: jest.fn(),
  drawWatermark: jest.fn(),
}));

// ---- helpers ----

const CONFIG = { fontSize: 48 } as unknown as StopwatchConfig;

/** setTimeout(0) を何周か回し、待っていない後続処理があれば走り切らせる */
async function flushAsync(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

function track<T>(p: Promise<T>) {
  const state = { settled: false, value: undefined as T | undefined, error: undefined as unknown };
  p.then(
    (v) => {
      state.settled = true;
      state.value = v;
    },
    (e) => {
      state.settled = true;
      state.error = e;
    },
  );
  return state;
}

beforeEach(() => {
  mockPendingWrites.length = 0;
  mockFsEvents.length = 0;
  mockEncoded.length = 0;
});

// ---- tests ----

const singlePngCases: [string, () => Promise<string>, string][] = [
  [
    "renderFinishSummaryPng",
    () => renderFinishSummaryPng(CONFIG, [], 61.23, 100, 1920, 1080),
    "swimhub-summary_1920x1080.png",
  ],
  ["renderWatermarkPng", () => renderWatermarkPng(1920, 1080), "swimhub-watermark_1920x1080.png"],
  [
    "renderTimerFramePng",
    () =>
      renderTimerFramePng({
        config: CONFIG,
        elapsedSeconds: 0,
        splitTimes: [],
        watermarkIcon: null,
        width: 1920,
        height: 1080,
        fileName: "swimhub-preroll.png",
      }),
    "swimhub-preroll.png",
  ],
];

describe("[S11] 1枚の PNG を書く関数は write の完了まで URI を返さない", () => {
  it.each(singlePngCases)(
    "%s: write が終わるまで resolve せず、終わったら書いたファイルの URI を返す",
    async (_label, run, fileName) => {
      const state = track(run());

      await flushAsync();
      expect(mockPendingWrites.map((w) => w.name)).toEqual([fileName]);
      // 描画したバイト列をそのまま書いている
      expect(mockPendingWrites[0].content).toBe(mockEncoded[0]);
      // write が終わっていないのに URI を返すと、FFmpeg が書きかけの PNG を読む
      expect(state.settled).toBe(false);

      mockPendingWrites[0].resolve();
      await flushAsync();
      expect(state.settled).toBe(true);
      expect(state.error).toBeUndefined();
      expect(state.value).toBe(`file:///mock/cache/${fileName}`);
    },
  );

  it.each(singlePngCases)(
    "%s: write が失敗したら URI を返さず、その失敗で reject する",
    async (_label, run) => {
      const state = track(run());

      await flushAsync();
      expect(mockPendingWrites).toHaveLength(1);
      mockPendingWrites[0].reject(new Error("ENOSPC: no space left on device"));
      await flushAsync();

      expect(state.settled).toBe(true);
      expect(state.value).toBeUndefined();
      expect(state.error).toEqual(new Error("ENOSPC: no space left on device"));
    },
  );
});

describe("[S11] renderTimerSequence は各フレームの write の完了を待ってから先へ進む", () => {
  // startSec 0 → endSec 0.5 を fps 10 で = 5 フレーム (YIELD_EVERY=4 をまたぐ)
  const FRAMES = 5;
  const run = (onProgress?: (done: number, total: number) => void) =>
    renderTimerSequence({
      config: CONFIG,
      startSec: 0,
      endSec: 0.5,
      fps: 10,
      width: 1920,
      height: 1080,
      elapsedFor: (t) => t,
      splitTimes: [],
      watermarkIcon: null,
      onProgress,
    });
  const frameName = (i: number) => `ol_${String(i).padStart(5, "0")}.png`;

  it("フレーム i の write が終わるまで、進捗通知・次フレームの作成・関数の resolve に進まない", async () => {
    const onProgress = jest.fn();
    const state = track(run(onProgress));

    for (let i = 1; i <= FRAMES; i++) {
      await flushAsync();
      // 未完了の write は常に今のフレームの1件だけ (前のフレームの完了を待ってから次を書く)
      expect(mockPendingWrites.map((w) => w.name)).toEqual([frameName(i)]);
      expect(mockPendingWrites[0].content).toBe(mockEncoded[i - 1]);
      // 次のフレームのファイルはまだ作られていない
      expect(mockFsEvents).not.toContain(`create:${frameName(i + 1)}`);
      // 進捗は書き終わったフレーム数だけ
      expect(onProgress).toHaveBeenCalledTimes(i - 1);
      expect(state.settled).toBe(false);

      mockPendingWrites[0].resolve();
    }

    await flushAsync();
    expect(state.settled).toBe(true);
    expect(state.error).toBeUndefined();
    expect(state.value).toMatchObject({
      frameCount: FRAMES,
      pattern: "file:///mock/cache/swimhub-ol-1920x1080/ol_%05d.png",
    });
    expect(onProgress).toHaveBeenLastCalledWith(FRAMES, FRAMES);
    // 全フレームが書き終わってから resolve している
    expect(mockFsEvents.filter((e) => e.startsWith("write:done:"))).toHaveLength(FRAMES);
  });

  it("途中のフレームの write が失敗したら、その失敗で reject し、書きかけの連番ディレクトリを消し、以降のフレームを書かない", async () => {
    const state = track(run());

    await flushAsync();
    expect(mockPendingWrites.map((w) => w.name)).toEqual([frameName(1)]);
    mockPendingWrites[0].resolve();
    await flushAsync();
    expect(mockPendingWrites.map((w) => w.name)).toEqual([frameName(2)]);
    mockPendingWrites[0].reject(new Error("ENOSPC: no space left on device"));
    await flushAsync();

    expect(state.settled).toBe(true);
    expect(state.value).toBeUndefined();
    expect(state.error).toEqual(new Error("ENOSPC: no space left on device"));

    const failAt = mockFsEvents.indexOf(`write:fail:${frameName(2)}`);
    expect(failAt).toBeGreaterThanOrEqual(0);
    // 失敗の後に連番ディレクトリを消している (一時ファイルの掃除)
    expect(mockFsEvents.indexOf("dir:delete", failAt)).toBeGreaterThan(failAt);
    // 失敗したフレームより後は作らない
    expect(mockFsEvents).not.toContain(`create:${frameName(3)}`);
  });
});

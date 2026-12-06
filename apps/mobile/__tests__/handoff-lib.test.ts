/**
 * timer-handoff Contract B1 / B3 の部品 (画面から切り出した純関数・API クライアント)。
 *  - 条件 29: upload-url (`type: "timer-handoff"`) の呼び方と `PREMIUM_REQUIRED` の判別、
 *             動画が 200MB または 600 秒を超えたかの判定
 *  - 条件 28: 購入後に `user_subscriptions` の反映を数秒おきに数回待つ
 *
 * 画面での使われ方 (案内・選択肢) は export-handoff-flow.test.tsx で確かめる。
 */
import { getTimerHandoffUploadUrls } from "../lib/handoff/swimhub-api";
import { SWIMHUB_API_URL } from "../lib/handoff/config";
import {
  exceedsHandoffVideoLimits,
  HANDOFF_VIDEO_MAX_BYTES,
  HANDOFF_VIDEO_MAX_SECONDS,
} from "../lib/handoff/video-limits";
import { waitForPremiumReflection } from "../lib/handoff/wait-for-premium";

jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({ data: { session: { access_token: "access-token-1" } } })),
    },
  },
}));

const ID = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe("B1: 本体 API の設定", () => {
  it("EXPO_PUBLIC_SWIMHUB_API_URL が無いときの既定は https://swim-hub.app", () => {
    expect(SWIMHUB_API_URL).toBe("https://swim-hub.app");
  });
});

describe("getTimerHandoffUploadUrls (§1.5 upload-url)", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("本体の upload-url に type: timer-handoff と handoff ID を Bearer で送り、パスと URL を返す", async () => {
    const body = {
      videoUploadUrl: "https://r2.example/put-video",
      thumbnailUploadUrl: "https://r2.example/put-thumb",
      videoPath: `videos/user-1/timer-handoff/${ID}.mp4`,
      thumbnailPath: `thumbnails/user-1/timer-handoff/${ID}.jpg`,
    };
    fetchMock.mockResolvedValue(jsonResponse(200, body));

    await expect(getTimerHandoffUploadUrls(ID)).resolves.toEqual(body);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://swim-hub.app/api/storage/videos/upload-url");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-token-1");
    expect(JSON.parse(init.body as string)).toEqual({
      type: "timer-handoff",
      id: ID,
      contentType: "video/mp4",
    });
  });

  it("403 PREMIUM_REQUIRED は code で判別できるエラーになる", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, {
        error: "PREMIUM_REQUIRED",
        message: "動画のアップロードは Premium 限定です",
        feature: "video_upload",
      }),
    );
    await expect(getTimerHandoffUploadUrls(ID)).rejects.toMatchObject({
      code: "PREMIUM_REQUIRED",
      statusCode: 403,
    });
  });

  it("それ以外の失敗は PREMIUM_REQUIRED ではないエラーになる", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: "予期しないエラーが発生しました" }));
    const err = await getTimerHandoffUploadUrls(ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).not.toBe("PREMIUM_REQUIRED");
  });
});

describe("exceedsHandoffVideoLimits (200MB / 600 秒)", () => {
  it("上限は 200MB (200 * 1024 * 1024 バイト。swim-hub の VideoUploader と同じ) と 600 秒", () => {
    expect(HANDOFF_VIDEO_MAX_BYTES).toBe(200 * 1024 * 1024);
    expect(HANDOFF_VIDEO_MAX_SECONDS).toBe(600);
  });

  it.each([
    [{ sizeBytes: 200 * 1024 * 1024, durationSec: 600 }, false], // ちょうどは超えていない
    [{ sizeBytes: 200 * 1024 * 1024 + 1, durationSec: 10 }, true],
    [{ sizeBytes: 1024, durationSec: 600.01 }, true],
    [{ sizeBytes: 300 * 1024 * 1024, durationSec: 700 }, true],
    [{ sizeBytes: 10 * 1024 * 1024, durationSec: 60 }, false],
  ])("%j → %s", (input, expected) => {
    expect(exceedsHandoffVideoLimits(input)).toBe(expected);
  });
});

describe("waitForPremiumReflection (購入後の反映待ち)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("反映されたらその時点で true (それ以上は確かめない)", async () => {
    const check = jest
      .fn<Promise<boolean>, []>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const p = waitForPremiumReflection(check, { intervalMs: 2000, maxAttempts: 5 });
    await jest.advanceTimersByTimeAsync(2000 * 10);
    await expect(p).resolves.toBe(true);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("最後まで反映されなければ maxAttempts 回確かめて false", async () => {
    const check = jest.fn<Promise<boolean>, []>().mockResolvedValue(false);
    const p = waitForPremiumReflection(check, { intervalMs: 2000, maxAttempts: 4 });
    await jest.advanceTimersByTimeAsync(2000 * 10);
    await expect(p).resolves.toBe(false);
    expect(check).toHaveBeenCalledTimes(4);
  });

  it("確かめる間隔をあける (一度に全部は確かめない)", async () => {
    const check = jest.fn<Promise<boolean>, []>().mockResolvedValue(false);
    void waitForPremiumReflection(check, { intervalMs: 2000, maxAttempts: 4 });
    await jest.advanceTimersByTimeAsync(100);
    expect(check.mock.calls.length).toBeLessThanOrEqual(1);
    await jest.advanceTimersByTimeAsync(2000);
    expect(check.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("既定値: 数回 (2〜10 回) 確かめて 1 分以内に終わる", async () => {
    const check = jest.fn<Promise<boolean>, []>().mockResolvedValue(false);
    const p = waitForPremiumReflection(check);
    await jest.advanceTimersByTimeAsync(60_000);
    await expect(p).resolves.toBe(false);
    expect(check.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(check.mock.calls.length).toBeLessThanOrEqual(10);
  });
});

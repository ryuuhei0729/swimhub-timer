/**
 * 書き出し画面 (app/(app)/export.tsx) の共通ハーネス。テストファイルでは ExportScreen より前に
 * `import { ... } from "./exportScreenHarness";` する。jest.config.js の testPathIgnorePatterns で
 * テストとしては集めない。
 *
 * モックするモジュール (テストファイル側で同じモジュールを jest.mock し直さない。挙動を変えたいときは
 * ここに設定項目を足す):
 *  - react-i18next      … t はキーをそのまま返す。オプション付きなら `キー {"percent":50}` の形
 *  - expo-router        … useRouter は harness.router。useFocusEffect は描画時に実行し、simulateRefocus() で
 *                          「別画面 (paywall など) から戻った」を再現する
 *  - expo-crypto        … randomUUID を node の crypto で返す (jest-expo の既定では undefined になる)
 *  - expo-file-system   … File (delete / size / exists)。size は setVideoStats() の値
 *  - ../contexts/AuthProvider … setHarnessAuth(AUTH.guest | AUTH.free | AUTH.premium) で切り替え、再描画される
 *  - ../lib/storeReview / ../lib/revenucat (hasActiveEntitlement) / ../lib/guest-daily-limit (常に使える)
 *  - ../lib/ads/rewarded-ad … 広告を出せない (コントローラ無し)。「広告を見て保存」を選ぶとそのまま保存できる
 *  - ../lib/overlay/render-offscreen / ../lib/video/export-pipeline … 書き出しは "/mock/output.mp4" を返す
 *  - ../lib/video/probe-video … 長さは setVideoStats() の値
 *  - ../lib/supabase    … from(table).insert(row)。結果は harness.insert.mockResolvedValue(...) で変える
 *  - ../lib/handoff/swimhub-api / upload-file / thumbnail (timer-handoff の部品)
 *  - ../lib/handoff/wait-for-premium … 本物を使い、待つ間隔だけ短くする (harness.waitForPremium は呼び出しのスパイ)。
 *                          反映は harness.refreshSubscription の実装で setHarnessAuth(AUTH.premium) を呼んで起こす
 *  - react-native の Linking.openURL / Alert.alert は resetExportHarness() でスパイする
 */
import { Alert, Linking, Platform } from "react-native";
import { act, fireEvent, waitFor } from "@testing-library/react-native";
import { useEditorStore, MOBILE_DEFAULT_STOPWATCH_CONFIG } from "../stores/editor-store";

type RenderResult = Awaited<ReturnType<typeof import("@testing-library/react-native").render>>;

// ---------------------------------------------------------------------------
// i18n / router
// ---------------------------------------------------------------------------
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && Object.keys(opts).length > 0 ? `${key} ${JSON.stringify(opts)}` : key,
  }),
}));

const mockRouter = {
  push: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  navigate: jest.fn(),
  dismiss: jest.fn(),
  canGoBack: jest.fn(() => true),
};
const mockFocus: { current: (() => unknown) | null } = { current: null };
jest.mock("expo-router", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  return {
    useRouter: () => mockRouter,
    useFocusEffect: (cb: () => unknown) => {
      mockFocus.current = cb;
      ReactActual.useEffect(() => {
        const cleanup = cb();
        return typeof cleanup === "function" ? (cleanup as () => void) : undefined;
      }, [cb]);
    },
    Redirect: () => null,
  };
});

/** paywall などから書き出し画面に戻ってきた (画面が再びフォーカスされた) */
export async function simulateRefocus(): Promise<void> {
  await act(async () => {
    mockFocus.current?.();
  });
}

jest.mock("expo-crypto", () => {
  const actual = jest.requireActual("expo-crypto");
  const nodeCrypto = jest.requireActual("crypto") as typeof import("crypto");
  return { ...actual, randomUUID: () => nodeCrypto.randomUUID() };
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
const PREMIUM_SUBSCRIPTION = {
  plan: "premium" as const,
  status: "active" as const,
  cancelAtPeriodEnd: false,
  premiumExpiresAt: null,
  trialEnd: null,
};
const FREE_SUBSCRIPTION = {
  plan: "free" as const,
  status: null,
  cancelAtPeriodEnd: false,
  premiumExpiresAt: null,
  trialEnd: null,
};
const mockRefreshSubscription = jest.fn(async () => {});
const baseAuth = {
  loading: false,
  signOut: jest.fn(async () => ({ error: null })),
  continueAsGuest: jest.fn(),
  refreshSubscription: mockRefreshSubscription,
};
const USER = { id: "user-1", email: "swimmer@example.com", user_metadata: {} };
export const AUTH = {
  guest: {
    ...baseAuth,
    user: null,
    session: null,
    isAuthenticated: false,
    subscription: null,
    subscriptionResolved: true,
    guestMode: true,
  },
  free: {
    ...baseAuth,
    user: USER,
    session: { access_token: "t" },
    isAuthenticated: true,
    subscription: FREE_SUBSCRIPTION,
    subscriptionResolved: true,
    guestMode: false,
  },
  premium: {
    ...baseAuth,
    user: USER,
    session: { access_token: "t" },
    isAuthenticated: true,
    subscription: PREMIUM_SUBSCRIPTION,
    subscriptionResolved: true,
    guestMode: false,
  },
};
export type HarnessAuth = (typeof AUTH)[keyof typeof AUTH];

let mockAuthState: HarnessAuth = AUTH.premium;
const mockAuthListeners = new Set<() => void>();
jest.mock("../contexts/AuthProvider", () => {
  const ReactActual = jest.requireActual("react") as typeof import("react");
  return {
    useAuth: () =>
      ReactActual.useSyncExternalStore(
        (listener: () => void) => {
          mockAuthListeners.add(listener);
          return () => {
            mockAuthListeners.delete(listener);
          };
        },
        () => mockAuthState,
      ),
  };
});

/** 認証状態を切り替える (描画中の画面は再描画される) */
export function setHarnessAuth(next: HarnessAuth): void {
  mockAuthState = next;
  mockAuthListeners.forEach((l) => l());
}

// ---------------------------------------------------------------------------
// 既存の書き出しまわり
// ---------------------------------------------------------------------------
jest.mock("../lib/storeReview", () => ({ requestStoreReviewOnce: jest.fn() }));

const mockHasActiveEntitlement = jest.fn(async () => false);
jest.mock("../lib/revenucat", () => ({
  hasActiveEntitlement: () => mockHasActiveEntitlement(),
  addCustomerInfoUpdateListener: jest.fn(() => () => {}),
}));

jest.mock("../lib/guest-daily-limit", () => ({
  canGuestUseToday: () => true,
  markGuestUsedToday: jest.fn(),
  getGuestTodayCount: () => 0,
}));

jest.mock("../lib/ads/rewarded-ad", () => ({
  createRewardedAdController: () => null,
}));

jest.mock("../lib/overlay/render-offscreen", () => ({
  renderTimerSequence: jest.fn().mockResolvedValue({
    dir: "seq",
    pattern: "seq/%05d.png",
    fps: 30,
    region: { x: 0, y: 0, width: 10, height: 10 },
  }),
  renderTimerFramePng: jest.fn().mockResolvedValue(null),
  renderFinishSummaryPng: jest.fn().mockResolvedValue(null),
  renderWatermarkPng: jest.fn().mockResolvedValue(null),
  deleteTimerSequence: jest.fn(),
}));

const mockVideoStats = { sizeBytes: 10 * 1024 * 1024, durationSec: 10 };
jest.mock("expo-file-system", () => ({
  File: class MockFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get size() {
      return mockVideoStats.sizeBytes;
    }
    get exists() {
      return true;
    }
    delete() {}
  },
}));

export const OUTPUT_PATH = "/mock/output.mp4";
const mockExportVideoWithStopwatch = jest.fn();
const mockCleanupExportFiles = jest.fn();
jest.mock("../lib/video/export-pipeline", () => {
  const actual = jest.requireActual("../lib/video/export-pipeline");
  return {
    ...actual,
    exportVideoWithStopwatch: (...args: unknown[]) => mockExportVideoWithStopwatch(...args),
    saveToPhotoLibrary: jest.fn(),
    cleanupExportFiles: (...args: unknown[]) => mockCleanupExportFiles(...args),
  };
});

jest.mock("../lib/video/probe-video", () => ({
  ...jest.requireActual("../lib/video/probe-video"),
  probeVideo: jest.fn(async () => ({
    width: 1920,
    height: 1080,
    duration: mockVideoStats.durationSec,
  })),
}));

// ---------------------------------------------------------------------------
// Supabase (timer_handoffs への insert)
// ---------------------------------------------------------------------------
type QueryResult = { data?: unknown; error: { code?: string; message?: string } | null };
type QueryChain = Promise<QueryResult> & {
  select: () => QueryChain;
  single: () => QueryChain;
  maybeSingle: () => QueryChain;
};
function mockQuery(result: Promise<QueryResult>): QueryChain {
  return Object.assign(result, {
    select: () => mockQuery(result),
    single: () => mockQuery(result),
    maybeSingle: () => mockQuery(result),
  });
}
const mockInsert = jest.fn<Promise<QueryResult>, [unknown, string]>();
const mockFrom = jest.fn((table: string) => ({
  insert: (row: unknown) => mockQuery(mockInsert(row, table)),
  upsert: (row: unknown) => mockQuery(mockInsert(row, table)),
  update: (row: unknown) => mockQuery(mockInsert(row, table)),
}));
jest.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => mockFrom(table),
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "t", user: { id: "user-1" } } },
      }),
    },
  },
  clearMmkvCaches: jest.fn(),
}));

// ---------------------------------------------------------------------------
// timer-handoff の部品
// ---------------------------------------------------------------------------
const mockGetUploadUrls = jest.fn();
jest.mock("../lib/handoff/swimhub-api", () => ({
  getTimerHandoffUploadUrls: (...args: unknown[]) => mockGetUploadUrls(...args),
}));

const mockUploadFile = jest.fn();
const mockGetLocalFileSize = jest.fn();
jest.mock("../lib/handoff/upload-file", () => ({
  uploadFileWithProgress: (...args: unknown[]) => mockUploadFile(...args),
  getLocalFileSize: (...args: unknown[]) => mockGetLocalFileSize(...args),
}));

const mockExtractThumbnail = jest.fn();
jest.mock("../lib/handoff/thumbnail", () => ({
  extractVideoThumbnail: (...args: unknown[]) => mockExtractThumbnail(...args),
}));

// 反映待ちは本物 (フックの確認処理 refreshSubscription → 再描画後の Premium 判定 を実際に通す)。
// 待つ間隔だけを短くする。harness.waitForPremium は呼び出しを数えるためのスパイ。
const mockWaitForPremium = jest.fn();
jest.mock("../lib/handoff/wait-for-premium", () => ({
  ...jest.requireActual("../lib/handoff/wait-for-premium"),
  waitForPremiumReflection: (...args: unknown[]) => mockWaitForPremium(...args),
}));
type WaitForPremium = typeof import("../lib/handoff/wait-for-premium").waitForPremiumReflection;
const actualWaitForPremium = (
  jest.requireActual("../lib/handoff/wait-for-premium") as typeof import("../lib/handoff/wait-for-premium")
).waitForPremiumReflection;
const WAIT_FOR_PREMIUM_TEST_INTERVAL_MS = 5;

// ---------------------------------------------------------------------------
// テストから使うもの
// ---------------------------------------------------------------------------
export const THUMBNAIL_URI = "file:///mock/thumb.jpg";
export function uploadUrlsFor(id: string) {
  return {
    videoUploadUrl: `https://r2.example/put/video/${id}`,
    thumbnailUploadUrl: `https://r2.example/put/thumb/${id}`,
    videoPath: `videos/user-1/timer-handoff/${id}.mp4`,
    thumbnailPath: `thumbnails/user-1/timer-handoff/${id}.jpg`,
  };
}

export const harness = {
  router: mockRouter,
  refreshSubscription: mockRefreshSubscription,
  hasActiveEntitlement: mockHasActiveEntitlement,
  exportVideo: mockExportVideoWithStopwatch,
  cleanupExportFiles: mockCleanupExportFiles,
  from: mockFrom,
  insert: mockInsert,
  getUploadUrls: mockGetUploadUrls,
  uploadFile: mockUploadFile,
  getLocalFileSize: mockGetLocalFileSize,
  extractThumbnail: mockExtractThumbnail,
  waitForPremium: mockWaitForPremium,
  openURL: null as unknown as jest.SpyInstance,
  alert: null as unknown as jest.SpyInstance,
};

/** 書き出した動画の大きさ・長さ (editor-store の videoMetadata.duration と probeVideo の両方に入れる) */
export function setVideoStats(stats: { sizeBytes?: number; durationSec?: number }): void {
  if (stats.sizeBytes !== undefined) mockVideoStats.sizeBytes = stats.sizeBytes;
  if (stats.durationSec !== undefined) {
    mockVideoStats.durationSec = stats.durationSec;
    const meta = useEditorStore.getState().videoMetadata;
    useEditorStore.setState({
      videoMetadata: { ...(meta ?? { width: 1920, height: 1080, name: "v" }), duration: stats.durationSec } as never,
    });
  }
}

const originalOS = Platform.OS;
export function setPlatformOS(os: "ios" | "android"): void {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

/**
 * 計測を確定した editor-store の状態。ゴール (100m) も splitTimes に入っている。
 * 送る値: finish_time 83.45、splits [25m 12.34 "浮き上がり遅い", 50m 30 ""]、finish_memo "タッチ流れた"
 */
export function seedFinishedRace(): void {
  useEditorStore.getState().reset();
  useEditorStore.setState({
    videoUri: "file:///mock/video.mp4",
    startTime: 1,
    videoMetadata: { duration: mockVideoStats.durationSec, width: 1920, height: 1080, name: "v" } as never,
    stopwatchConfig: MOBILE_DEFAULT_STOPWATCH_CONFIG,
    exportSettings: { resolution: "720" },
    splitTimes: [
      { distance: 25, time: 12.345, lapTime: null, memo: "浮き上がり遅い" },
      { distance: 50, time: 30.009, lapTime: null, memo: "" },
      { distance: 100, time: 83.456, lapTime: null, memo: "タッチ流れた" },
    ],
    raceDistance: 100,
    isFinished: true,
    finishTime: 83.456,
    finishMemo: "タッチ流れた",
  });
}
export const EXPECTED_ROW_WITHOUT_VIDEO = {
  race_distance: 100,
  finish_time: 83.45,
  splits: [
    { distance: 25, split_time: 12.34, memo: "浮き上がり遅い" },
    { distance: 50, split_time: 30, memo: "" },
  ],
  finish_memo: "タッチ流れた",
  video_path: null,
  video_thumbnail_path: null,
};

export function resetExportHarness(auth: HarnessAuth = AUTH.premium): void {
  jest.clearAllMocks();
  mockAuthState = auth;
  mockFocus.current = null;
  mockVideoStats.sizeBytes = 10 * 1024 * 1024;
  mockVideoStats.durationSec = 10;
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => originalOS });

  mockHasActiveEntitlement.mockReset().mockResolvedValue(false);
  mockExportVideoWithStopwatch.mockReset().mockResolvedValue(OUTPUT_PATH);
  mockCleanupExportFiles.mockReset().mockResolvedValue(undefined);
  mockInsert.mockReset().mockResolvedValue({ data: null, error: null });
  mockGetUploadUrls.mockReset().mockImplementation(async (id: string) => uploadUrlsFor(id));
  mockUploadFile.mockReset().mockResolvedValue(undefined);
  mockGetLocalFileSize.mockReset().mockImplementation(async () => mockVideoStats.sizeBytes);
  mockExtractThumbnail.mockReset().mockResolvedValue(THUMBNAIL_URI);
  mockWaitForPremium
    .mockReset()
    .mockImplementation((check: Parameters<WaitForPremium>[0], options?: Parameters<WaitForPremium>[1]) =>
      actualWaitForPremium(check, { ...options, intervalMs: WAIT_FOR_PREMIUM_TEST_INTERVAL_MS }),
    );
  // 既定では購入しても user_subscriptions に反映されない。反映させるテストは
  // harness.refreshSubscription.mockImplementation(...) で setHarnessAuth(AUTH.premium) を呼ぶ
  mockRefreshSubscription.mockReset().mockResolvedValue(undefined);

  harness.openURL?.mockRestore?.();
  harness.alert?.mockRestore?.();
  harness.openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  harness.alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});

  seedFinishedRace();
}

// ---------------------------------------------------------------------------
// 画面操作のヘルパー
//   案内・選択肢はシート (画面内の Modal) でも Alert.alert でも実装できるよう、両方を探す
// ---------------------------------------------------------------------------
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function keyPattern(key: string): RegExp {
  return new RegExp(`^${escapeRegExp(key)}( |$)`);
}

type AlertButton = { text?: string; onPress?: () => void };
function findAlertButton(key: string): AlertButton | null {
  const calls = harness.alert.mock.calls as [string, string?, AlertButton[]?][];
  for (let i = calls.length - 1; i >= 0; i--) {
    const button = calls[i]?.[2]?.find((b) => b.text !== undefined && keyPattern(key).test(b.text));
    if (button) return button;
  }
  return null;
}
function alertMentions(key: string): boolean {
  const calls = harness.alert.mock.calls as [string, string?][];
  return calls.some(
    ([title, message]) =>
      keyPattern(key).test(title ?? "") || (message !== undefined && keyPattern(key).test(message)),
  );
}

/** key の文言 (シートの見出し・本文・案内、または Alert のタイトル・本文) が出ていること */
export async function expectShown(screen: RenderResult, key: string): Promise<void> {
  await waitFor(() => {
    const inTree = screen.queryAllByText(keyPattern(key)).length > 0;
    if (!inTree && !alertMentions(key)) {
      throw new Error(`"${key}" が画面にも Alert にも出ていない`);
    }
  });
}

/** key の文言が出ていないこと */
export function expectNotShown(screen: RenderResult, key: string): void {
  expect(screen.queryAllByText(keyPattern(key))).toHaveLength(0);
  expect(alertMentions(key)).toBe(false);
}

/** key のボタン (画面内のボタン、または Alert のボタン) を押す */
export async function pressChoice(screen: RenderResult, key: string): Promise<void> {
  let target: { kind: "tree" } | { kind: "alert"; button: AlertButton } | null = null;
  await waitFor(() => {
    if (screen.queryAllByText(keyPattern(key)).length > 0) {
      target = { kind: "tree" };
      return;
    }
    const button = findAlertButton(key);
    if (button) {
      target = { kind: "alert", button };
      return;
    }
    throw new Error(`"${key}" のボタンが見つからない`);
  });
  const found = target as { kind: "tree" } | { kind: "alert"; button: AlertButton } | null;
  if (found?.kind === "tree") {
    const nodes = screen.getAllByText(keyPattern(key));
    await fireEvent.press(nodes[nodes.length - 1]!);
  } else if (found?.kind === "alert") {
    await act(async () => {
      found.button.onPress?.();
    });
  }
}

/** 書き出しを完了させる (非 Premium は「広告を見て保存」を選ぶ。広告は出せないのでそのまま保存できる) */
export async function exportToCompletion(screen: RenderResult): Promise<void> {
  await fireEvent.press(screen.getByText("exportScreen.startExport"));
  const watchAd = screen.queryByText("exportScreen.watchAdAndSave");
  if (watchAd) await fireEvent.press(watchAd);
  await waitFor(() => expect(mockExportVideoWithStopwatch).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByText("exportScreen.complete")).toBeTruthy(), {
    timeout: 4000,
  });
}

/** insert された行 (配列で渡されても 1 行目) */
export function insertedRow(callIndex = 0): Record<string, unknown> {
  const arg = mockInsert.mock.calls[callIndex]?.[0];
  const row = Array.isArray(arg) ? arg[0] : arg;
  if (!row || typeof row !== "object") throw new Error("insert が呼ばれていない");
  return row as Record<string, unknown>;
}

/** timer が records / split_times に書いていないこと (条件 36) */
export function expectNoRecordsWrite(): void {
  const tables = mockFrom.mock.calls.map((c) => c[0]);
  expect(tables).not.toContain("records");
  expect(tables).not.toContain("split_times");
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

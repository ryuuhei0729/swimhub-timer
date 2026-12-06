/**
 * timer-handoff Contract B3 / B6 / B7 — 書き出し完了画面から SwimHub へ送る流れ。
 *   条件 26: 「SwimHub に送る」が出る。ゲストはログインのシート、ログイン後に書き出し済みの動画を失わずに送れる
 *   条件 27: 無料は案内シート。「動画なしで送る」でアップロードせずに insert して本体を開く
 *   条件 28: 案内シートから購入すると、反映を待って動画付きで送れる
 *   条件 29: Premium は upload-url → PUT → insert → 本体を開く。進捗・失敗時の選択肢・PREMIUM_REQUIRED・200MB/600 秒
 *   条件 30: insert の主キー重複 (23505) は成功扱い。権限エラー (42501) は「このアカウントでは送れません」
 *   条件 31: 本体が無いとき iOS は App Store (id6756808731)、Android は案内文
 *   条件 33: ゲストで measure 要求があるとき、送るときにログインを求め「ログインせずに戻る」で要求を消して returnUrl を開く
 *   条件 34: 要求があるとき主ボタンが「SwimHub に戻って反映」になり、id = requestId で送って returnUrl を開く
 *   条件 36: (どのテストでも) timer は records / split_times に書かない
 *
 * 文言はキーで探す (react-i18next はハーネスでキーを返すモック)。案内・選択肢はシートでも Alert でもよい
 * (pressChoice / expectShown が両方を探す)。手動確認が要る部分 (実際のログイン画面からの戻り・サンドボックス購入)
 * は QA の Verification Checklist に書いてある。
 */
import {
  AUTH,
  EXPECTED_ROW_WITHOUT_VIDEO,
  OUTPUT_PATH,
  THUMBNAIL_URI,
  UUID_RE,
  expectNoRecordsWrite,
  expectNotShown,
  expectShown,
  exportToCompletion,
  harness,
  insertedRow,
  pressChoice,
  resetExportHarness,
  setHarnessAuth,
  setPlatformOS,
  setVideoStats,
  simulateRefocus,
  uploadUrlsFor,
  type HarnessAuth,
} from "./exportScreenHarness";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import ExportScreen from "../app/(app)/export";
import { useEditorStore } from "../stores/editor-store";
import { ApiError } from "../lib/api-client";
import {
  saveMeasureRequest,
  getMeasureRequest,
  clearMeasureRequest,
} from "../stores/measure-request-store";

jest.setTimeout(30_000);

const SWIMHUB_APP_STORE_URL = "https://apps.apple.com/app/id6756808731";
const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const RETURN_URL = `swimhub://timer-result/${REQUEST_ID}`;

beforeEach(() => {
  resetExportHarness(AUTH.premium);
  clearMeasureRequest();
});

afterEach(() => {
  expectNoRecordsWrite();
});

async function renderExported(auth: HarnessAuth = AUTH.premium) {
  setHarnessAuth(auth);
  const screen = await render(<ExportScreen />);
  await exportToCompletion(screen);
  return screen;
}

function openedUrls(): string[] {
  return harness.openURL.mock.calls.map((c) => c[0] as string);
}

describe("条件 26: 書き出し完了画面の「SwimHub に送る」", () => {
  it("書き出し前は出ず、書き出しが完了すると「SwimHub に送る」と補足が出る", async () => {
    const screen = await render(<ExportScreen />);
    expect(screen.queryByText("handoff.sendToSwimHub")).toBeNull();

    await exportToCompletion(screen);

    expect(screen.getByText("handoff.sendToSwimHub")).toBeTruthy();
    expect(screen.getByText("handoff.sendToSwimHubHint")).toBeTruthy();
  });

  it.each([
    ["無料", AUTH.free],
    ["ゲスト", AUTH.guest],
  ])("%s でも書き出し完了画面に出る", async (_label, auth) => {
    const screen = await renderExported(auth);
    expect(screen.getByText("handoff.sendToSwimHub")).toBeTruthy();
  });

  it("ゲスト: 送ろうとするとログインを促すシートが出て、送信はしない", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await expectShown(screen, "handoff.loginRequiredTitle");
    expect(harness.insert).not.toHaveBeenCalled();
    expect(harness.getUploadUrls).not.toHaveBeenCalled();
    expect(openedUrls()).toEqual([]);
  });

  it("ゲスト: シートの「ログイン」でログイン画面へ進む", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.login");

    expect(harness.router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/\(auth\)\//));
    // 書き出した動画を消さない
    expect(harness.cleanupExportFiles).not.toHaveBeenCalled();
  });

  it("ゲスト: シートの「ログイン」で、書き出し済みの動画を引き継ぐ印 (exportedVideoPath) を付ける", async () => {
    const screen = await renderExported(AUTH.guest);
    expect(useEditorStore.getState().exportedVideoPath).toBeNull();
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.login");
    expect(useEditorStore.getState().exportedVideoPath).toBe(OUTPUT_PATH);
  });

  /**
   * ゲストがシートの「ログイン」でログイン画面へ行き、ログインせずに書き出し画面へ戻る。
   * AuthGate の <Slot /> はフォーカス中のルートしか描画しないので、書き出し画面は作り直される。
   */
  async function guestBackFromLoginWithoutSigningIn() {
    const first = await renderExported(AUTH.guest);
    await pressChoice(first, "handoff.sendToSwimHub");
    await pressChoice(first, "handoff.login");
    await first.unmount();
    return render(<ExportScreen />);
  }

  it("ゲスト: ログインせずに戻ったとき (画面は作り直される) も、書き出した動画と完了状態 (広告視聴済み) が残る", async () => {
    const screen = await guestBackFromLoginWithoutSigningIn();

    // 書き出し直さずに、完了画面 (保存・共有・送る) がそのまま出る
    expect(screen.queryByText("exportScreen.startExport")).toBeNull();
    expect(screen.getByText("exportScreen.saveToLibrary")).toBeTruthy();
    expect(screen.getByText("handoff.sendToSwimHub")).toBeTruthy();
    // 広告の選択肢や視聴待ちに戻らない
    expect(screen.queryByText("exportScreen.watchAdAndSave")).toBeNull();
    expect(harness.exportVideo).toHaveBeenCalledTimes(1);
    expect(harness.cleanupExportFiles).not.toHaveBeenCalled();

    // もう一度送ろうとすると、ふたたびログインのシートが出る
    await pressChoice(screen, "handoff.sendToSwimHub");
    await expectShown(screen, "handoff.loginRequiredTitle");
  });

  it("ゲスト: ログインせずに戻った書き出し画面で「完了」を押すと、印が消えて動画を片付ける", async () => {
    const screen = await guestBackFromLoginWithoutSigningIn();

    await fireEvent.press(screen.getByText("common.done"));

    expect(useEditorStore.getState().exportedVideoPath).toBeNull();
    expect(harness.cleanupExportFiles.mock.calls[0]?.[0]).toBe(OUTPUT_PATH);
  });

  it("印が消えた後 (書き出し画面から (app) の別の画面へ移った後) に開いた書き出し画面は、前の動画を引き継がない", async () => {
    const first = await renderExported(AUTH.guest);
    await pressChoice(first, "handoff.sendToSwimHub");
    await pressChoice(first, "handoff.login");
    await first.unmount();
    // ホームなどへ移ったときに AuthGate が印を消す (auth-gate.test.tsx で確かめる)
    useEditorStore.getState().setExportedVideoPath(null);

    const second = await render(<ExportScreen />);
    expect(second.getByText("exportScreen.startExport")).toBeTruthy();
    expect(second.queryByText("handoff.sendToSwimHub")).toBeNull();
  });

  it("ゲスト → ログイン: 書き出し画面が作り直されても、書き出し済みの動画で送信を続けられる (書き出し直さない)", async () => {
    const first = await renderExported(AUTH.guest);
    await pressChoice(first, "handoff.sendToSwimHub");
    await pressChoice(first, "handoff.login");
    // ログイン画面 → AuthGate のリダイレクトで書き出し画面は一度アンマウントされる
    // (RNTL v14 の unmount は Promise を返す。await しないと act が重なり、後続のテストの描画が壊れる)
    await first.unmount();

    setHarnessAuth(AUTH.premium);
    const second = await render(<ExportScreen />);
    await pressChoice(second, "handoff.sendToSwimHub");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(harness.exportVideo).toHaveBeenCalledTimes(1);
    expect(harness.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileUri: OUTPUT_PATH, contentType: "video/mp4" }),
    );
    const row = insertedRow();
    expect(row.video_path).toBe(uploadUrlsFor(row.id as string).videoPath);
    await waitFor(() => expect(openedUrls()).toContain(`swimhub://timer-result/${row.id}`));
  });
});

describe("条件 27: 無料は案内シート → 動画なしで送る", () => {
  it("案内シートに見出し・本文・「Premium にアップグレード」・「動画なしで送る」が出る", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await expectShown(screen, "handoff.premiumVideoTitle");
    await expectShown(screen, "handoff.premiumVideoMessage");
    await expectShown(screen, "handoff.upgradeToPremium");
    await expectShown(screen, "handoff.sendWithoutVideo");
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("「動画なしで送る」: アップロードせずに timer_handoffs へ insert し、swimhub://timer-result/{id} を開く", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(harness.from).toHaveBeenCalledWith("timer_handoffs");
    expect(harness.getUploadUrls).not.toHaveBeenCalled();
    expect(harness.uploadFile).not.toHaveBeenCalled();

    const row = insertedRow();
    expect(row).toMatchObject(EXPECTED_ROW_WITHOUT_VIDEO);
    expect(row.id).toMatch(UUID_RE);

    await waitFor(() => expect(openedUrls()).toEqual([`swimhub://timer-result/${row.id}`]));
    expect(harness.openURL.mock.invocationCallOrder[0]!).toBeGreaterThan(
      harness.insert.mock.invocationCallOrder[0]!,
    );
  });
});

describe("条件 28: 案内シートから購入 → 反映を待って動画付きで送る", () => {
  it("「Premium にアップグレード」で paywall を開き、その時点では送らない", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.upgradeToPremium");

    expect(harness.router.push).toHaveBeenCalledWith("/(app)/paywall");
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("購入して戻ると反映を待ち、反映されたら書き出し済みの動画付きで送る", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.upgradeToPremium");

    // paywall で購入した: RevenueCat は有効。user_subscriptions には 2 回目の再取得で反映される
    // (反映待ちは本物。フックの確認処理 refreshSubscription → Premium 判定 を実際に通す)
    harness.hasActiveEntitlement.mockResolvedValue(true);
    let refreshes = 0;
    harness.refreshSubscription.mockImplementation(async () => {
      refreshes += 1;
      if (refreshes === 2) setHarnessAuth(AUTH.premium);
    });
    await simulateRefocus();

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(harness.waitForPremium).toHaveBeenCalledTimes(1);
    // 1 回目は反映されていないので、もう一度確かめてから送っている
    expect(harness.refreshSubscription).toHaveBeenCalledTimes(2);
    expect(harness.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileUri: OUTPUT_PATH, contentType: "video/mp4" }),
    );
    expect(harness.exportVideo).toHaveBeenCalledTimes(1);
    const row = insertedRow();
    expect(row.video_path).toBe(uploadUrlsFor(row.id as string).videoPath);
    await waitFor(() => expect(openedUrls()).toEqual([`swimhub://timer-result/${row.id}`]));
  });

  it("購入せずに paywall を閉じて戻ったら、無料の案内シートをもう一度出す (v1.1 §7)", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.upgradeToPremium");
    expectNotShown(screen, "handoff.premiumVideoTitle");

    harness.hasActiveEntitlement.mockResolvedValue(false);
    await simulateRefocus();

    await expectShown(screen, "handoff.premiumVideoTitle");
    await expectShown(screen, "handoff.sendWithoutVideo");
    expect(harness.waitForPremium).not.toHaveBeenCalled();
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("反映されなければ案内を出し、動画付きでは送らない", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.upgradeToPremium");

    // 購入はできたが、user_subscriptions には反映されないまま (refreshSubscription しても無料のまま)
    harness.hasActiveEntitlement.mockResolvedValue(true);
    await simulateRefocus();

    await expectShown(screen, "handoff.premiumNotReflected");
    // 一度で諦めず、何度か確かめている
    expect(harness.refreshSubscription.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(harness.uploadFile).not.toHaveBeenCalled();
    expect(harness.insert).not.toHaveBeenCalled();
  });

  async function reachNotReflected() {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.upgradeToPremium");
    harness.hasActiveEntitlement.mockResolvedValue(true); // 反映はされない (ハーネスの既定)
    await simulateRefocus();
    await expectShown(screen, "handoff.premiumNotReflected");
    return screen;
  }

  it("反映されなかった案内から「動画なしで送る」を選べる (v1.1 §7)", async () => {
    const screen = await reachNotReflected();
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(insertedRow()).toMatchObject(EXPECTED_ROW_WITHOUT_VIDEO);
    expect(harness.uploadFile).not.toHaveBeenCalled();
    await waitFor(() => expect(openedUrls()).toEqual([`swimhub://timer-result/${insertedRow().id}`]));
  });

  it("反映されなかった案内の「閉じる」は閉じるだけで、何も送らない (v1.1 §7)", async () => {
    const screen = await reachNotReflected();
    await pressChoice(screen, "common.close");

    await waitFor(() => expectNotShown(screen, "handoff.premiumNotReflected"));
    expect(harness.insert).not.toHaveBeenCalled();
    expect(openedUrls()).toEqual([]);
    // 書き出し完了画面に戻り、もう一度送れる
    expect(screen.getByText("handoff.sendToSwimHub")).toBeTruthy();
  });
});

describe("条件 29: Premium は upload-url → PUT → insert → 本体を開く", () => {
  it("同じ handoff ID で upload-url を取り、動画とサムネイルを PUT してから insert し、本体を開く", async () => {
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await waitFor(() => expect(openedUrls()).toHaveLength(1));
    expect(harness.getUploadUrls).toHaveBeenCalledTimes(1);
    const id = harness.getUploadUrls.mock.calls[0]![0] as string;
    expect(id).toMatch(UUID_RE);
    const urls = uploadUrlsFor(id);

    expect(harness.extractThumbnail).toHaveBeenCalledWith(OUTPUT_PATH);
    expect(harness.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fileUri: OUTPUT_PATH,
        uploadUrl: urls.videoUploadUrl,
        contentType: "video/mp4",
      }),
    );
    expect(harness.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fileUri: THUMBNAIL_URI,
        uploadUrl: urls.thumbnailUploadUrl,
        contentType: "image/jpeg",
      }),
    );

    expect(insertedRow()).toEqual({
      ...EXPECTED_ROW_WITHOUT_VIDEO,
      id,
      video_path: urls.videoPath,
      video_thumbnail_path: urls.thumbnailPath,
    });
    expect(openedUrls()).toEqual([`swimhub://timer-result/${id}`]);

    // 順序: upload-url → PUT (全部) → insert → 本体を開く
    const order = (m: jest.Mock | jest.SpyInstance) => m.mock.invocationCallOrder;
    const lastUpload = Math.max(...order(harness.uploadFile));
    expect(order(harness.getUploadUrls)[0]!).toBeLessThan(Math.min(...order(harness.uploadFile)));
    expect(lastUpload).toBeLessThan(order(harness.insert)[0]!);
    expect(order(harness.insert)[0]!).toBeLessThan(order(harness.openURL)[0]!);
  });

  it("アップロード中は進捗を表示する", async () => {
    let finishUpload: () => void = () => {};
    harness.uploadFile.mockImplementation(
      ({ onProgress }: { onProgress?: (fraction: number) => void }) =>
        new Promise<void>((resolve) => {
          onProgress?.(0.5);
          finishUpload = resolve;
        }),
    );
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await waitFor(() =>
      expect(screen.getAllByText(/^handoff\.uploading .*"percent":50/).length).toBeGreaterThan(0),
    );
    expect(harness.insert).not.toHaveBeenCalled();

    harness.uploadFile.mockResolvedValue(undefined);
    await act(async () => finishUpload());
    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
  });

  it("サムネイルが作れなければサムネイル無しで動画だけ送る", async () => {
    harness.extractThumbnail.mockResolvedValue(null);
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(harness.uploadFile).toHaveBeenCalledTimes(1);
    expect(harness.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({ fileUri: OUTPUT_PATH, contentType: "video/mp4" }),
    );
    const row = insertedRow();
    expect(row.video_path).toBe(uploadUrlsFor(row.id as string).videoPath);
    expect(row.video_thumbnail_path).toBeNull();
  });

  it("アップロードに失敗したら「動画なしで送る / やり直す」。やり直すと再アップロードして動画付きで送る", async () => {
    harness.uploadFile.mockRejectedValueOnce(new Error("network"));
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await expectShown(screen, "handoff.uploadFailed");
    await expectShown(screen, "handoff.sendWithoutVideo");
    expect(harness.insert).not.toHaveBeenCalled();
    const uploadsBeforeRetry = harness.uploadFile.mock.calls.length;

    await pressChoice(screen, "handoff.retry");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(harness.uploadFile.mock.calls.length).toBeGreaterThan(uploadsBeforeRetry);
    const row = insertedRow();
    expect(row.video_path).toBe(uploadUrlsFor(row.id as string).videoPath);
    await waitFor(() => expect(openedUrls()).toEqual([`swimhub://timer-result/${row.id}`]));
  });

  it("アップロードに失敗して「動画なしで送る」を選ぶと、動画なしで insert して本体を開く", async () => {
    harness.uploadFile.mockRejectedValueOnce(new Error("network"));
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await expectShown(screen, "handoff.uploadFailed");

    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    const row = insertedRow();
    expect(row).toMatchObject(EXPECTED_ROW_WITHOUT_VIDEO);
    await waitFor(() => expect(openedUrls()).toEqual([`swimhub://timer-result/${row.id}`]));
  });

  it("upload-url が PREMIUM_REQUIRED なら無料の案内シートを出し、アップロードしない", async () => {
    harness.getUploadUrls.mockRejectedValue(new ApiError("premium", "PREMIUM_REQUIRED", 403));
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await expectShown(screen, "handoff.premiumVideoTitle");
    await expectShown(screen, "handoff.sendWithoutVideo");
    expect(harness.uploadFile).not.toHaveBeenCalled();
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["200MB を超える", { sizeBytes: 200 * 1024 * 1024 + 1 }],
    ["600 秒を超える", { durationSec: 601 }],
  ])("動画が%sときは「動画なしで送る」を案内し、アップロードしない", async (_label, stats) => {
    setVideoStats(stats);
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await expectShown(screen, "handoff.videoTooLarge");
    expect(harness.uploadFile).not.toHaveBeenCalled();

    await pressChoice(screen, "handoff.sendWithoutVideo");
    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expect(insertedRow()).toMatchObject(EXPECTED_ROW_WITHOUT_VIDEO);
    expect(harness.uploadFile).not.toHaveBeenCalled();
  });

  it("200MB ちょうど・600 秒ちょうどは案内せず動画付きで送る", async () => {
    setVideoStats({ sizeBytes: 200 * 1024 * 1024, durationSec: 600 });
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.sendToSwimHub");

    await waitFor(() => expect(harness.insert).toHaveBeenCalledTimes(1));
    expectNotShown(screen, "handoff.videoTooLarge");
    expect(insertedRow().video_path).not.toBeNull();
  });
});

describe("条件 30: insert の結果", () => {
  it("主キー重複 (23505) は成功扱いで本体を開く", async () => {
    harness.insert.mockResolvedValue({
      data: null,
      error: { code: "23505", message: "duplicate key value violates unique constraint" },
    });
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(openedUrls()).toHaveLength(1));
    expect(openedUrls()[0]).toBe(`swimhub://timer-result/${insertedRow().id}`);
  });

  it("権限エラー (42501。保護者アカウントなど) は「このアカウントでは送れません」で、本体を開かない", async () => {
    harness.insert.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "guardian accounts are read-only" },
    });
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await expectShown(screen, "handoff.accountCannotSend");
    expect(openedUrls()).toEqual([]);
  });
});

describe("条件 31: 本体 (SwimHub) が入っていないとき", () => {
  it("iOS: 開けなければ SwimHub の App Store (id6756808731) を開く", async () => {
    setPlatformOS("ios");
    harness.openURL.mockRejectedValueOnce(new Error("No app to open URL"));
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(openedUrls()).toHaveLength(2));
    expect(openedUrls()[0]).toBe(`swimhub://timer-result/${insertedRow().id}`);
    expect(openedUrls()[1]).toBe(SWIMHUB_APP_STORE_URL);
  });

  it("Android: ストアは開かず案内文を出す", async () => {
    setPlatformOS("android");
    harness.openURL.mockRejectedValueOnce(new Error("No app to open URL"));
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.sendToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await expectShown(screen, "handoff.swimHubNotInstalled");
    expect(openedUrls()).toEqual([`swimhub://timer-result/${insertedRow().id}`]);
  });
});

describe("条件 33・34: SwimHub からの計測要求 (measure) があるとき", () => {
  beforeEach(() => {
    saveMeasureRequest({ requestId: REQUEST_ID, distance: 100, returnUrl: RETURN_URL });
  });

  it("要求がある間は「SwimHub に戻って反映」だけを出し、「SwimHub に送る」と補足は出さない (v1.1 §7)", async () => {
    const screen = await renderExported(AUTH.premium);
    expect(screen.getByText("handoff.returnToSwimHub")).toBeTruthy();
    expect(screen.queryByText("handoff.sendToSwimHub")).toBeNull();
    expect(screen.queryByText("handoff.sendToSwimHubHint")).toBeNull();
  });

  it("条件 34: Premium — 主ボタン「SwimHub に戻って反映」で id = requestId で送り、returnUrl を開いて要求を消す", async () => {
    const screen = await renderExported(AUTH.premium);
    await pressChoice(screen, "handoff.returnToSwimHub");

    await waitFor(() => expect(openedUrls()).toEqual([RETURN_URL]));
    expect(harness.getUploadUrls).toHaveBeenCalledWith(REQUEST_ID);
    expect(insertedRow()).toEqual({
      ...EXPECTED_ROW_WITHOUT_VIDEO,
      id: REQUEST_ID,
      video_path: uploadUrlsFor(REQUEST_ID).videoPath,
      video_thumbnail_path: uploadUrlsFor(REQUEST_ID).thumbnailPath,
    });
    expect(getMeasureRequest()).toBeNull();
  });

  it("条件 34: 無料 — 案内シートから「動画なしで送る」で id = requestId で送り、returnUrl を開いて要求を消す", async () => {
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.returnToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await waitFor(() => expect(openedUrls()).toEqual([RETURN_URL]));
    expect(insertedRow()).toMatchObject({ ...EXPECTED_ROW_WITHOUT_VIDEO, id: REQUEST_ID });
    expect(getMeasureRequest()).toBeNull();
  });

  it("送信に失敗した (insert が権限エラー) ときは要求を消さない", async () => {
    harness.insert.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    const screen = await renderExported(AUTH.free);
    await pressChoice(screen, "handoff.returnToSwimHub");
    await pressChoice(screen, "handoff.sendWithoutVideo");

    await expectShown(screen, "handoff.accountCannotSend");
    expect(getMeasureRequest()).not.toBeNull();
    expect(openedUrls()).toEqual([]);
  });

  it("条件 33: ゲスト — 送るときにログインを求め、「ログインせずに戻る」も出す", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.returnToSwimHub");

    await expectShown(screen, "handoff.loginRequiredTitle");
    await expectShown(screen, "handoff.login");
    await expectShown(screen, "handoff.returnWithoutLogin");
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("条件 33: ゲスト — 「ログインせずに戻る」で要求を消して returnUrl を開く (送信はしない)", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.returnToSwimHub");
    await pressChoice(screen, "handoff.returnWithoutLogin");

    await waitFor(() => expect(openedUrls()).toEqual([RETURN_URL]));
    expect(getMeasureRequest()).toBeNull();
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("条件 33: ゲスト — ログインのシートの「閉じる」は閉じるだけで、要求を消さず SwimHub も開かない", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.returnToSwimHub");
    await expectShown(screen, "handoff.returnWithoutLogin");
    await pressChoice(screen, "common.close");

    await waitFor(() => expectNotShown(screen, "handoff.loginRequiredTitle"));
    expect(getMeasureRequest()).toEqual({
      requestId: REQUEST_ID,
      distance: 100,
      returnUrl: RETURN_URL,
    });
    expect(openedUrls()).toEqual([]);
    expect(harness.insert).not.toHaveBeenCalled();
  });

  it("条件 33: ゲスト — 「ログイン」を選んだときは要求を残す (ログイン後に送れる)", async () => {
    const screen = await renderExported(AUTH.guest);
    await pressChoice(screen, "handoff.returnToSwimHub");
    await pressChoice(screen, "handoff.login");

    expect(harness.router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/\(auth\)\//));
    expect(getMeasureRequest()).toEqual({
      requestId: REQUEST_ID,
      distance: 100,
      returnUrl: RETURN_URL,
    });
  });
});

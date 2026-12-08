import { useState, useCallback, useEffect, useRef, useMemo, type ComponentRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Alert,
  Dimensions,
  Platform,
  ScrollView,
  Modal,
} from "react-native";
import { useRouter } from "expo-router";
import type * as SharingType from "expo-sharing";
import { useTranslation } from "react-i18next";
import { useEditorStore } from "../../stores/editor-store";
import { useAuth } from "../../contexts/AuthProvider";
import {
  formatTime,
  getAvailableResolutions,
  shouldShowWatermark,
  checkIsPremium,
  getEffectivePlan,
} from "@swimhub-timer/shared";
import type { ExportResolution } from "@swimhub-timer/shared";
import {
  exportVideoWithStopwatch,
  saveToPhotoLibrary,
  cleanupExportFiles,
  computeSummaryStartT,
  type TimerSequenceInput,
} from "../../lib/video/export-pipeline";
import {
  createRewardedAdController,
  type AdState,
  type RewardedAdController,
} from "../../lib/ads/rewarded-ad";
import { hasActiveEntitlement } from "../../lib/revenucat";
import { requestStoreReviewOnce } from "../../lib/storeReview";
import { colors, spacing, radius, fontSize } from "../../lib/theme";
import {
  canGuestUseToday,
  markGuestUsedToday,
  getGuestTodayCount,
} from "../../lib/guest-daily-limit";
import { GuestExportIndicator } from "../../components/plan/GuestExportIndicator";
import { HandoffSheetModal } from "../../components/handoff/HandoffSheetModal";
import { localFileExists } from "../../lib/handoff/local-file";
import { useSwimHubHandoff } from "../../hooks/useSwimHubHandoff";
import { FinishSummaryTable } from "../../components/splits/FinishSummaryTable";
import {
  getStopwatchWrapperStyle,
  getMeasuredWrapperStyle,
} from "../../components/stopwatch/StopwatchOverlay";

// Phase 2 (design-skia-unified-renderer.md §4.2/§5): render the finish-summary
// overlay with the shared Skia renderer instead of capturing the RN
// FinishSummaryTable via react-native-view-shot. Keep this OFF until the Phase 0
// native spike (skia-smoke.tsx) is GO *and* the live preview is swapped to
// StopwatchSkiaOverlay — otherwise the Skia export would no longer match the
// still-RN preview. When ON, a Skia failure transparently falls back to the
// view-shot capture below, so flipping it can never produce a blank summary.
const USE_SKIA_SUMMARY = true;

// Phase 4 (design-skia-unified-renderer.md §4.2/§5): render the live timer (and
// active split) as a Skia PNG sequence overlaid by FFmpeg, retiring `drawtext`
// so the timer box height matches the preview exactly. Heaviest path (fps ×
// window frames) — keep OFF until Phase 0 is GO, the preview is on
// StopwatchSkiaOverlay, and the ffmpeg-fork's image2 demuxer is confirmed.
// For a fully pixel-matched overlay also enable USE_SKIA_SUMMARY; otherwise the
// summary still comes from the view-shot capture (functional, but not matched
// to the Skia-rendered timer).
const USE_SKIA_TIMER_SEQUENCE = true;
const SKIA_TIMER_SEQUENCE_FPS = 30;

// react-native-view-shot loaded lazily to avoid crashing in Expo Go
function getCaptureRef() {
  try {
    const { captureRef } = require("react-native-view-shot") as typeof import("react-native-view-shot");
    return captureRef;
  } catch {
    return null;
  }
}

/** ログインから引き継ぐ書き出し済みの動画。ファイルが無ければ引き継がない */
function restorableExportedVideoPath(): string | null {
  const path = useEditorStore.getState().exportedVideoPath;
  return path && localFileExists(path) ? path : null;
}

export default function ExportScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { subscription, subscriptionResolved, guestMode, refreshSubscription } = useAuth();
  const effectivePlan = getEffectivePlan(subscription, guestMode);
  const {
    videoUri,
    videoMetadata,
    startTime,
    stopwatchConfig,
    exportSettings,
    setExportSettings,
    splitTimes,
    isFinished,
    finishTime,
    raceDistance,
  } = useEditorStore();

  // --- Encoding state ---
  const [isExporting, setIsExporting] = useState(false);
  // `isExporting` は再描画されて初めて反映されるので、同一フレーム内の二度押しは
  // 止められない。プリロール PNG は解像度ごとに固定パス (swimhub-preroll_WxH.png) で、
  // writePng が書き込み前に既存ファイルを消し、finally が終了時に消す。二重起動すると
  // 先行 export の finally が後続の入力 PNG を消し、overlay 欠落や失敗につながる。
  const exportInProgressRef = useRef(false);
  const [progress, setProgress] = useState(0);
  // SwimHub へ送るためにログインして画面が作り直されたときは、書き出し済みの動画を引き継ぐ
  // (ログイン画面に移ると (app) が作り直されるので、ログインせずに戻ったゲストも引き継ぐ。
  //  印は書き出し画面以外の (app) の画面に移ると AuthGate が消す)
  const [restoredOutputPath] = useState(() => restorableExportedVideoPath());
  const [outputPath, setOutputPath] = useState<string | null>(restoredOutputPath);
  useEffect(() => {
    useEditorStore.getState().setExportedVideoPath(null);
  }, []);
  const [error, setError] = useState<string | null>(null);

  // --- Ad state ---
  // 流れ: 書き出しボタン → (非 Premium のみ) 「広告を見て保存 / Premium で広告なし」を選択
  // → 広告を見るを選ぶと書き出しを開始し、その待ち時間に広告を表示する。
  // リワード広告はユーザーが自分で視聴を選んだときだけ表示する（AdMob ポリシー）。
  const adControllerRef = useRef<RewardedAdController | null>(null);
  const adUnsubscribeRef = useRef<(() => void) | null>(null);
  const [adState, setAdState] = useState<AdState>("idle");
  // 引き継いだ動画は広告の視聴も済んでいる
  const [adRewardEarned, setAdRewardEarned] = useState(restoredOutputPath !== null);
  // 広告を出せない（読み込み失敗・SDK なし）→ 保存を止めずに通す
  const [adUnavailable, setAdUnavailable] = useState(false);
  // ユーザーが「広告を見て保存」を選んだ（読み込み完了次第表示してよい）
  const [adOptedIn, setAdOptedIn] = useState(false);
  const [showAdChoice, setShowAdChoice] = useState(false);
  // プラン取得が未確定のまま書き出したときに、RevenueCat で Premium と確認できた
  const [premiumByEntitlement, setPremiumByEntitlement] = useState(false);

  // --- Export limit state ---
  const [limitReached, setLimitReached] = useState(false);

  // --- Summary PNG capture ref & URI ---
  const summaryViewRef = useRef<ComponentRef<typeof View>>(null);
  const [capturedSummaryUri, setCapturedSummaryUri] = useState<string | null>(null);
  const [captureSummaryLayout, setCaptureSummaryLayout] = useState<
    { width: number; height: number } | null
  >(null);
  const summaryReadyRef = useRef(false);

  // --- Derived ---
  const exportComplete = outputPath !== null;
  const isPremium = checkIsPremium(subscription);
  const adFree = isPremium || premiumByEntitlement;
  // 広告の視聴待ち（まだ報酬を得ておらず、広告を出せない状態でもない）
  const adPending = !adFree && !adRewardEarned && !adUnavailable;
  const canProceed = exportComplete && !adPending;
  const duration = videoMetadata?.duration ?? 0;
  const availableResolutions = getAvailableResolutions(effectivePlan);
  const showWatermark = shouldShowWatermark(effectivePlan);

  // `|| ` (not `??`): some Android pickers report width/height as 0 rather than
  // null. A 0 would flow into Skia.Surface.MakeOffscreen(0, 0) → null → every
  // overlay render throws and the timer/summary/watermark silently vanish.
  // Treat 0 as "unknown" and fall back to a sane default resolution.
  const videoWidth = videoMetadata?.width || 1920;
  const videoHeight = videoMetadata?.height || 1080;

  const remainingExports = useMemo(() => {
    if (effectivePlan === "premium" || effectivePlan === "free") return null;
    if (effectivePlan === "guest") {
      const used = getGuestTodayCount("timer");
      return Math.max(0, 1 - used);
    }
    return null;
  }, [effectivePlan]);

  const ALL_RESOLUTIONS: { key: ExportResolution; label: string }[] = [
    { key: "original", label: t("exportScreen.original") },
    { key: "1080", label: "1080p" },
    { key: "720", label: "720p" },
  ];

  // Normalize resolution when available resolutions change (e.g. plan downgrade)
  useEffect(() => {
    if (!availableResolutions.includes(exportSettings.resolution)) {
      setExportSettings({ resolution: availableResolutions[0] ?? "720" });
    }
  }, [availableResolutions, exportSettings.resolution, setExportSettings]);

  // --- Ad controller lifecycle ---
  const ensureAdController = useCallback((): RewardedAdController | null => {
    if (adControllerRef.current) return adControllerRef.current;
    const controller = createRewardedAdController();
    if (!controller) return null;
    adUnsubscribeRef.current = controller.onStateChange((state) => {
      setAdState(state);
      if (state === "rewarded") {
        setAdRewardEarned(true);
      }
    });
    adControllerRef.current = controller;
    return controller;
  }, []);

  const disposeAdController = useCallback(() => {
    adUnsubscribeRef.current?.();
    adUnsubscribeRef.current = null;
    adControllerRef.current?.dispose();
    adControllerRef.current = null;
  }, []);

  useEffect(() => disposeAdController, [disposeAdController]);

  // Preload (load only — never show) once we know this user will see ads:
  // plan resolved and not Premium. While the plan is still unknown we don't
  // touch the ad SDK at all, so a paying user is never sent ad requests.
  const shouldPreloadAd = subscriptionResolved && !adFree;
  useEffect(() => {
    if (!shouldPreloadAd) return;
    const controller = ensureAdController();
    if (controller && controller.getState() === "idle") controller.load();
  }, [shouldPreloadAd, ensureAdController]);

  // Became ad-free (e.g. bought Premium from the choice sheet) → drop the ad.
  useEffect(() => {
    if (adFree) {
      disposeAdController();
      setAdState("idle");
      setAdOptedIn(false);
    }
  }, [adFree, disposeAdController]);

  // Show the ad once it's loaded — but only after the user chose to watch it.
  useEffect(() => {
    if (!adOptedIn || adState !== "loaded" || !adPending) return;
    adControllerRef.current?.show().catch(() => setAdUnavailable(true));
  }, [adOptedIn, adState, adPending]);

  // Closed before earning the reward: do NOT re-show automatically. Preload a
  // fresh ad and let the user choose again (watch ad / go Premium) from the UI.
  useEffect(() => {
    if (adState !== "dismissed") return;
    setAdOptedIn(false);
    adControllerRef.current?.load();
  }, [adState]);

  // 書き出し完了の画面が出たらストアの評価を依頼する (端末ごとに1回)。広告を見た場合は、
  // 報酬を得てもまだ広告が画面にあるので、閉じる ("closed") まで待つ。
  const adOnScreen = adState === "showing" || adState === "rewarded";
  useEffect(() => {
    if (canProceed && !adOnScreen) void requestStoreReviewOnce();
  }, [canProceed, adOnScreen]);

  // Fallback: if the ad the user opted into genuinely fails to load/show, let
  // them save without it after a short delay (shows the "ad failed" note first).
  useEffect(() => {
    if (adOptedIn && adState === "error" && !adUnavailable) {
      const timer = setTimeout(() => setAdUnavailable(true), 2000);
      return () => clearTimeout(timer);
    }
  }, [adOptedIn, adState, adUnavailable]);

  // User chose "watch ad". Shows immediately if loaded, otherwise once loaded
  // (the effect above). A failed/idle/dismissed ad is (re)loaded here — this is
  // the single retry before the fallback lets them through.
  const watchAd = useCallback(() => {
    setAdOptedIn(true);
    const controller = ensureAdController();
    if (!controller) {
      setAdUnavailable(true);
      return;
    }
    const state = controller.getState();
    if (state === "loaded") {
      // Show right away from the tap, before the export's heavy JS work starts.
      controller.show().catch(() => setAdUnavailable(true));
    } else if (state === "idle" || state === "error" || state === "dismissed") {
      controller.load();
    }
  }, [ensureAdController]);

  const goPremium = useCallback(() => {
    router.push("/(app)/paywall");
  }, [router]);

  // Set limitReached based on remaining exports (guest only; free/premium unlimited)
  useEffect(() => {
    if (effectivePlan === "premium" || effectivePlan === "free") {
      setLimitReached(false);
      return;
    }
    if (effectivePlan === "guest") {
      setLimitReached(!canGuestUseToday("timer"));
      return;
    }
  }, [effectivePlan]);

  // Pre-capture the summary PNG once the off-screen wrapper has laid out and
  // settled to pixel-based positioning. captureSummaryLayout becoming
  // non-null is the signal that the wrapper re-rendered with absolute coords
  // — the capture before that point would use the percentage/transform style
  // that doesn't always survive view-shot's snapshot.
  useEffect(() => {
    // The Skia summary path renders headlessly at export time — no view-shot
    // pre-capture needed (and capturing here would pre-fill capturedSummaryUri,
    // shadowing the Skia render).
    if (USE_SKIA_SUMMARY) return;
    if (!isFinished || finishTime === null) return;
    if (!captureSummaryLayout) return;
    if (summaryReadyRef.current) return;
    const handle = setTimeout(() => {
      const captureRef = getCaptureRef();
      if (!captureRef || !summaryViewRef.current) return;
      captureRef(summaryViewRef, {
        format: "png",
        quality: 1.0,
        width: videoWidth,
        height: videoHeight,
        // iOS-only: use renderInContext instead of the default
        // drawViewHierarchyInRect. Recommended by the view-shot README when
        // the default strategy returns a blank bitmap.
        useRenderInContext: true,
      })
        .then((uri) => {
          summaryReadyRef.current = true;
          setCapturedSummaryUri(uri);
        })
        .catch(() => {
          // Leave summaryReadyRef false so handleExport will try again.
        });
    }, 100);
    return () => clearTimeout(handle);
  }, [isFinished, finishTime, videoWidth, videoHeight, captureSummaryLayout]);

  const runExport = useCallback(async () => {
    if (exportInProgressRef.current) return;

    if (!videoUri || startTime === null) {
      Alert.alert(t("common.error"), t("exportScreen.needVideoAndStart"));
      return;
    }

    if (effectivePlan === "guest") {
      if (!canGuestUseToday("timer")) {
        setLimitReached(true);
        return;
      }
    }

    let resolvedSettings = exportSettings;
    if (!availableResolutions.includes(exportSettings.resolution)) {
      const fallback = availableResolutions[0] ?? "720";
      setExportSettings({ resolution: fallback });
      resolvedSettings = { ...exportSettings, resolution: fallback };
    }

    exportInProgressRef.current = true;
    setIsExporting(true);
    setProgress(0);
    setError(null);

    // --- Capture summary PNG (only when finished) ---
    // If pre-capture (on mount) already produced a URI, reuse it. Otherwise
    // capture now. Pre-capture avoids the race where the off-screen view
    // hadn't fully rendered by the time the user pressed the export button.
    let summaryImageUri: string | null = capturedSummaryUri;

    // Preferred path: render the summary headlessly with the shared Skia
    // renderer (pixel-identical to the Skia preview). Lazily required so the
    // Skia native module is only touched when the flag is on.
    if (USE_SKIA_SUMMARY && isFinished && finishTime !== null) {
      try {
        const { renderFinishSummaryPng } =
          require("../../lib/overlay/render-offscreen") as typeof import("../../lib/overlay/render-offscreen");
        summaryImageUri = await renderFinishSummaryPng(
          stopwatchConfig,
          splitTimes,
          finishTime,
          raceDistance,
          videoWidth,
          videoHeight,
        );
        setCapturedSummaryUri(summaryImageUri);
      } catch (e) {
        // Fall through to the view-shot capture below.
        console.warn("[export] Skia summary render failed; using view-shot", e);
      }
    }

    if (
      !summaryImageUri &&
      isFinished &&
      finishTime !== null &&
      summaryViewRef.current
    ) {
      try {
        const captureRef = getCaptureRef();
        if (captureRef) {
          summaryImageUri = await captureRef(summaryViewRef, {
            format: "png",
            quality: 1.0,
            width: videoWidth,
            height: videoHeight,
            // Must match the pre-capture options (see effect above): without
            // useRenderInContext the iOS default (drawViewHierarchyInRect)
            // bakes the wrapper's near-zero opacity into the bitmap, so the
            // summary overlay ends up invisible in the exported video.
            useRenderInContext: true,
          });
          setCapturedSummaryUri(summaryImageUri);
        }
      } catch (e) {
        // PNG capture failed — export without summary overlay, but surface it
        // so a blank summary in the output isn't silently mistaken for "works".
        console.warn("[export] summary PNG capture failed", e);
        summaryImageUri = null;
      }
    }

    // --- Pre-render the Skia timer PNG sequence (Phase 4, flag-gated) ---
    // Frames are rendered at native video resolution with the unscaled config;
    // the export filtergraph scales them to the output resolution.
    let timerSequence: TimerSequenceInput | null = null;
    let timerSequenceDir: string | null = null;
    // Tracked separately from `timerSequence.preRollImageUri` so the `finally`
    // block below can delete it even if an error after this point leaves
    // `timerSequence` reassigned to null (see the catch at the bottom of this
    // if-block).
    let preRollImageUri: string | null = null;
    if (USE_SKIA_TIMER_SEQUENCE && startTime !== null) {
      try {
        const summaryStartAbs =
          isFinished && finishTime !== null
            ? computeSummaryStartT(startTime, finishTime, duration)
            : null;
        const endAbs = summaryStartAbs ?? duration;
        // Render the timer sequence over [seqStart, endAbs): a short 0:00
        // pre-roll before the start signal (to match the preview) plus the race
        // itself — freezing at finishTime and hiding when the summary appears.
        // Rendering from video-time 0 (as before) emitted thousands of
        // byte-identical "0:00" frames when the race started late in a long
        // clip, freezing the JS thread and filling the disk (the export then
        // hung at 0%). elapsedFor still maps each frame's video time correctly.
        const PRE_ROLL_SECONDS = 3;
        const seqStart = Math.max(0, startTime - PRE_ROLL_SECONDS);
        if (endAbs > seqStart) {
          const elapsedFor = (videoSec: number) => {
            const e = Math.max(0, videoSec - startTime);
            return isFinished && finishTime !== null ? Math.min(e, finishTime) : e;
          };
          const { renderTimerSequence, renderTimerFramePng } =
            require("../../lib/overlay/render-offscreen") as typeof import("../../lib/overlay/render-offscreen");
          const seq = await renderTimerSequence({
            config: stopwatchConfig,
            startSec: seqStart,
            endSec: endAbs,
            fps: SKIA_TIMER_SEQUENCE_FPS,
            width: videoWidth,
            height: videoHeight,
            elapsedFor,
            splitTimes,
            watermarkIcon: null, // watermark stays a separate FFmpeg overlay
            // Surface render progress so the UI isn't frozen at 0% during the
            // (potentially long) headless PNG-sequence render.
            onProgress: (done, total) => {
              if (total > 0) setProgress(done / total);
            },
          });
          timerSequenceDir = seq.dir;
          // Static "0:00" pre-roll covering [0, seqStart): the preview shows
          // 0:00 from video time 0 (elapsed = max(0, currentVideoTime -
          // startTime)), but the sequence above only covers [seqStart, endAbs)
          // — leaving t=0..seqStart with no overlay at all in the export. A
          // single full-frame PNG is enough because elapsed is 0 (unchanging)
          // for the entire pre-roll window; rendering it as a PNG sequence
          // instead is what caused the JS-thread-freeze regression noted above.
          // Only needed when the pre-roll window is non-empty — seqStart is 0
          // whenever startTime <= PRE_ROLL_SECONDS (see Math.max(0, ...)
          // above), which already covers `startTime <= 0` and small positive
          // values without any extra branching here.
          preRollImageUri =
            seqStart > 0
              ? await renderTimerFramePng({
                  config: stopwatchConfig,
                  elapsedSeconds: 0,
                  // Mirror frame 0 of the sequence (elapsedFor(seqStart) === 0).
                  splitTimes,
                  watermarkIcon: null, // watermark stays a separate FFmpeg overlay
                  width: videoWidth,
                  height: videoHeight,
                  fileName: `swimhub-preroll_${videoWidth}x${videoHeight}.png`,
                })
              : null;
          timerSequence = {
            pattern: seq.pattern,
            fps: seq.fps,
            startT: seqStart, // frame 0 = video time seqStart
            endT: endAbs,
            region: seq.region,
            preRollImageUri,
          };
        }
      } catch (e) {
        // Fall back to the drawtext timer path.
        console.warn("[export] Skia timer sequence render failed; using drawtext", e);
        timerSequence = null;
      }
    }

    // --- Render the watermark with Skia (pixel-identical to the preview) ---
    let watermarkImageUri: string | null = null;
    if (USE_SKIA_SUMMARY && showWatermark) {
      try {
        const { renderWatermarkPng } =
          require("../../lib/overlay/render-offscreen") as typeof import("../../lib/overlay/render-offscreen");
        watermarkImageUri = await renderWatermarkPng(videoWidth, videoHeight);
      } catch (e) {
        // Fall back to the FFmpeg drawtext watermark.
        console.warn("[export] Skia watermark render failed; using drawtext", e);
        watermarkImageUri = null;
      }
    }

    // --- Start encoding ---
    try {
      const durationMs = duration * 1000;
      const path = await exportVideoWithStopwatch(
        videoUri,
        startTime,
        stopwatchConfig,
        isFinished,
        finishTime,
        videoHeight,
        resolvedSettings,
        (timeMs) => {
          if (durationMs > 0) {
            setProgress(Math.min(timeMs / durationMs, 1));
          }
        },
        showWatermark,
        summaryImageUri,
        splitTimes,
        raceDistance,
        duration,
        timerSequence,
        watermarkImageUri,
      );
      setOutputPath(path);
      setProgress(1);

      if (effectivePlan === "guest") {
        markGuestUsedToday("timer");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("exportScreen.errorDuringExport"));
    } finally {
      exportInProgressRef.current = false;
      setIsExporting(false);
      if (timerSequenceDir) {
        try {
          const { deleteTimerSequence } =
            require("../../lib/overlay/render-offscreen") as typeof import("../../lib/overlay/render-offscreen");
          deleteTimerSequence(timerSequenceDir);
        } catch {
          // ignore cleanup errors
        }
      }
      // The pre-roll PNG (SC-1) is a single file outside `timerSequenceDir`
      // (see renderTimerFramePng's writePng), so `deleteTimerSequence` above
      // doesn't reach it. FFmpeg has already read it as an overlay input by
      // this point (success or failure), so it's safe to delete unconditionally.
      if (preRollImageUri) {
        try {
          const { File } = require("expo-file-system") as typeof import("expo-file-system");
          new File(preRollImageUri).delete();
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }, [
    videoUri,
    startTime,
    stopwatchConfig,
    isFinished,
    finishTime,
    exportSettings,
    availableResolutions,
    setExportSettings,
    duration,
    showWatermark,
    effectivePlan,
    videoWidth,
    videoHeight,
    splitTimes,
    raceDistance,
    capturedSummaryUri,
    t,
  ]);

  // 書き出しボタン: Premium はそのまま書き出し、それ以外は広告の選択肢を出す。
  const choosingRef = useRef(false);
  const handleExport = useCallback(async () => {
    if (exportInProgressRef.current || choosingRef.current) return;

    if (!videoUri || startTime === null) {
      Alert.alert(t("common.error"), t("exportScreen.needVideoAndStart"));
      return;
    }
    if (effectivePlan === "guest" && !canGuestUseToday("timer")) {
      setLimitReached(true);
      return;
    }

    if (adFree || adRewardEarned) {
      await runExport();
      return;
    }

    choosingRef.current = true;
    try {
      // プランが未確定（取得中・オフライン等）のログインユーザーは、Premium の可能性が
      // あるので広告を出す前に RevenueCat のキャッシュ込みの購入情報で確認する。
      if (!subscriptionResolved && !guestMode) {
        void refreshSubscription();
        if (await hasActiveEntitlement()) {
          setPremiumByEntitlement(true);
          await runExport();
          return;
        }
      }
      setShowAdChoice(true);
    } finally {
      choosingRef.current = false;
    }
  }, [
    videoUri,
    startTime,
    effectivePlan,
    adFree,
    adRewardEarned,
    subscriptionResolved,
    guestMode,
    refreshSubscription,
    runExport,
    t,
  ]);

  const handleChooseWatchAd = useCallback(() => {
    setShowAdChoice(false);
    watchAd();
    void runExport();
  }, [watchAd, runExport]);

  const handleChoosePremium = useCallback(() => {
    setShowAdChoice(false);
    goPremium();
  }, [goPremium]);

  const handleSaveToLibrary = useCallback(async () => {
    if (!outputPath) return;
    try {
      await saveToPhotoLibrary(outputPath);
      Alert.alert(t("exportScreen.saveComplete"), t("exportScreen.savedToLibrary"));
    } catch (e) {
      Alert.alert(t("common.error"), e instanceof Error ? e.message : t("exportScreen.saveFailed"));
    }
  }, [outputPath, t]);

  const handleShare = useCallback(async () => {
    if (!outputPath) return;
    try {
      const Sharing = require("expo-sharing") as typeof SharingType;
      await Sharing.shareAsync(outputPath, {
        mimeType: "video/mp4",
        ...(Platform.OS === "ios" ? { UTI: "public.mpeg-4" } : {}),
      });
    } catch {
      // User cancelled share sheet
    }
  }, [outputPath]);

  const handleDone = useCallback(async () => {
    useEditorStore.getState().setExportedVideoPath(null);
    await cleanupExportFiles(outputPath, capturedSummaryUri);
    router.back();
  }, [router, outputPath, capturedSummaryUri]);

  const progressPercent = Math.round(progress * 100);
  const handoff = useSwimHubHandoff(outputPath);

  // The hidden view-shot capture view is only needed for the legacy (non-Skia)
  // summary path; with USE_SKIA_SUMMARY the summary is rendered headlessly, so
  // skip mounting the large off-screen view (avoids needless re-renders).
  const showSummaryCapture = !USE_SKIA_SUMMARY && isFinished && finishTime !== null;

  // Measured size of the inner summary table — used to position the wrapper
  // with absolute pixels instead of a `transform: translate(-50%, -50%)`
  // (which on iOS/Android sometimes isn't picked up by view-shot, so the
  // capture would be empty/clipped → no summary in the exported video).
  const captureWrapperStyle = captureSummaryLayout
    ? getMeasuredWrapperStyle(
        stopwatchConfig.summaryPosition,
        stopwatchConfig.summaryAnchor,
        videoWidth,
        videoHeight,
        captureSummaryLayout,
      )
    : getStopwatchWrapperStyle(
        stopwatchConfig.summaryPosition,
        stopwatchConfig.summaryAnchor,
      );

  return (
    <View style={styles.container}>
      {/* Hidden summary view for PNG capture — rendered on-screen but at
          near-zero opacity. Off-screen (top:-100000) was unreliable on
          recent iOS/RN versions: view-shot would return an empty bitmap.
          collapsable={false} keeps Android's view manager from
          short-circuiting it. */}
      {showSummaryCapture && (
        <View
          ref={summaryViewRef}
          style={[
            styles.summaryCapture,
            { width: videoWidth, height: videoHeight },
          ]}
          pointerEvents="none"
          collapsable={false}
        >
          <View
            style={captureWrapperStyle}
            collapsable={false}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              setCaptureSummaryLayout((prev) =>
                prev && prev.width === width && prev.height === height
                  ? prev
                  : { width, height },
              );
            }}
          >
            <FinishSummaryTable
              splitTimes={splitTimes}
              finishTime={finishTime!}
              config={{
                textColor: stopwatchConfig.textColor,
                backgroundColor: stopwatchConfig.backgroundColor,
                fontFamily: stopwatchConfig.fontFamily,
              }}
              // Reproduce the preview's visual proportions at native video resolution.
              // The preview clamps cells to a readable minimum (e.g. 28px) at the
              // device's screen width; to match, we scale that clamp threshold up by
              // (videoWidth / screenWidth). The 0.5 factor is the clamp transition
              // point (28/56), so the formula degrades gracefully on wider screens.
              scaleFactor={
                Math.max(0.5 * videoWidth / Dimensions.get("window").width, 1) *
                stopwatchConfig.summaryScale
              }
              raceDistance={raceDistance}
            />
          </View>
        </View>
      )}

      {/* Scrollable settings — keeps the export button reachable on short
          screens / large font scales. The capture view above stays outside
          so its (0,0) view-shot anchoring is unaffected. */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>

      {/* Summary */}
      <View style={styles.summaryCard}>
        <Text style={styles.summaryTitle}>{t("exportScreen.settings")}</Text>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>{t("exportScreen.startTime")}</Text>
          <Text style={styles.summaryValue}>
            {startTime !== null ? formatTime(startTime) : t("exportScreen.notSet")}
          </Text>
        </View>
        <View style={styles.summaryRow}>
          <Text style={styles.summaryLabel}>{t("exportScreen.splitsLabel")}</Text>
          <Text style={styles.summaryValue}>{t("splits.count", { count: splitTimes.length })}</Text>
        </View>
      </View>

      {/* Resolution */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t("exportScreen.resolution")}</Text>
        <View style={styles.resolutionRow}>
          {ALL_RESOLUTIONS.map((r) => {
            const active = exportSettings.resolution === r.key;
            const isLocked = !availableResolutions.includes(r.key);
            return (
              <Pressable
                key={r.key}
                style={[
                  styles.resBtn,
                  active && styles.resBtnActive,
                  isLocked && styles.resBtnLocked,
                ]}
                onPress={() => {
                  if (isLocked) {
                    router.push("/(app)/paywall");
                  } else {
                    setExportSettings({ resolution: r.key });
                  }
                }}
              >
                <Text
                  style={[
                    styles.resBtnText,
                    active && styles.resBtnTextActive,
                    isLocked && styles.resBtnTextLocked,
                  ]}
                >
                  {r.label}
                </Text>
                {isLocked && <Text style={styles.premiumBadge}>{t("auth.premiumOnly")}</Text>}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Tier indicator (guest remaining / free upsell / premium: nothing) */}
      {!exportComplete && (
        <GuestExportIndicator
          plan={effectivePlan}
          remaining={remainingExports}
          onActionPress={() => router.push("/(auth)/get-started")}
        />
      )}

      {/* Progress / waiting for ad / done / export button */}
      {isExporting || (exportComplete && !canProceed) ? (
        <View style={styles.progressSection}>
          <Text style={styles.progressText}>
            {t("exportScreen.encodingPercent", { percent: progressPercent })}
          </Text>
          <View style={styles.progressBar}>
            <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
          </View>
          {adPending && !adOptedIn ? (
            // Closed the ad early → let them choose again (never auto re-show).
            <View style={styles.adRetrySection}>
              <Text style={styles.adWaitText}>{t("exportScreen.adDismissedPrompt")}</Text>
              <Pressable style={styles.adChoicePrimaryBtn} onPress={watchAd}>
                <Text style={styles.adChoicePrimaryText}>{t("exportScreen.watchAdAndSave")}</Text>
              </Pressable>
              <Pressable style={styles.adChoiceSecondaryBtn} onPress={goPremium}>
                <Text style={styles.adChoiceSecondaryText}>{t("exportScreen.premiumNoAds")}</Text>
              </Pressable>
            </View>
          ) : adPending && adState === "loading" ? (
            <Text style={styles.adWaitText}>{t("exportScreen.adLoading")}</Text>
          ) : adPending && adState === "error" ? (
            <Text style={styles.adWaitText}>{t("exportScreen.adFailed")}</Text>
          ) : adPending && exportComplete ? (
            <Text style={styles.adWaitText}>{t("exportScreen.adWatchPrompt")}</Text>
          ) : null}
        </View>
      ) : canProceed ? (
        <View style={styles.doneSection}>
          <Text style={styles.doneText}>{t("exportScreen.complete")}</Text>
          <View style={styles.actionRow}>
            <Pressable style={styles.saveBtn} onPress={handleSaveToLibrary}>
              <Text style={styles.saveBtnText}>{t("exportScreen.saveToLibrary")}</Text>
            </Pressable>
            <Pressable style={styles.shareBtn} onPress={handleShare}>
              <Text style={styles.shareBtnText}>{t("exportScreen.share")}</Text>
            </Pressable>
          </View>
          {/* SwimHub へ送る。要求 (SwimHub からの計測依頼) があるときは「戻って反映」だけ出す */}
          {handoff.uploadPercent !== null ? (
            <Text style={styles.handoffProgress}>
              {t("handoff.uploading", { percent: handoff.uploadPercent })}
            </Text>
          ) : (
            <View style={styles.handoffSection}>
              <Pressable
                style={[styles.handoffBtn, handoff.busy && styles.exportBtnDisabled]}
                onPress={handoff.send}
                disabled={handoff.busy}
              >
                <Text style={styles.handoffBtnText}>
                  {handoff.hasMeasureRequest
                    ? t("handoff.returnToSwimHub")
                    : t("handoff.sendToSwimHub")}
                </Text>
              </Pressable>
              {!handoff.hasMeasureRequest && (
                <Text style={styles.handoffHint}>{t("handoff.sendToSwimHubHint")}</Text>
              )}
            </View>
          )}
          <Pressable style={styles.doneBtn} onPress={handleDone}>
            <Text style={styles.doneBtnText}>{t("common.done")}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.exportSection}>
          {error && (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}
          <Pressable
            style={({ pressed }) => [
              styles.exportBtn,
              pressed && styles.exportBtnPressed,
              (!startTime || limitReached) && styles.exportBtnDisabled,
            ]}
            onPress={handleExport}
            disabled={!startTime || limitReached}
          >
            <Text style={styles.exportBtnText}>{t("exportScreen.startExport")}</Text>
          </Pressable>
        </View>
      )}
      </ScrollView>

      {/* 非 Premium: 書き出し前に広告視聴を自分で選んでもらう（リワード広告はオプトイン必須） */}
      <Modal
        visible={showAdChoice}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAdChoice(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.adChoiceCard}>
            <Text style={styles.adChoiceTitle}>{t("exportScreen.adChoiceTitle")}</Text>
            <Text style={styles.adChoiceMessage}>{t("exportScreen.adChoiceMessage")}</Text>
            <Pressable style={styles.adChoicePrimaryBtn} onPress={handleChooseWatchAd}>
              <Text style={styles.adChoicePrimaryText}>{t("exportScreen.watchAdAndSave")}</Text>
            </Pressable>
            <Pressable style={styles.adChoiceSecondaryBtn} onPress={handleChoosePremium}>
              <Text style={styles.adChoiceSecondaryText}>{t("exportScreen.premiumNoAds")}</Text>
            </Pressable>
            <Pressable style={styles.adChoiceCancelBtn} onPress={() => setShowAdChoice(false)}>
              <Text style={styles.adChoiceCancelText}>{t("common.cancel")}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <HandoffSheetModal
        sheet={handoff.sheet}
        hasMeasureRequest={handoff.hasMeasureRequest}
        onClose={handoff.closeSheet}
        onLogin={handoff.login}
        onReturnWithoutLogin={handoff.returnWithoutLogin}
        onUpgrade={handoff.upgrade}
        onSendWithoutVideo={handoff.sendWithoutVideo}
        onRetry={handoff.retry}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.xl,
  },
  // Hidden view for summary PNG capture, sized to videoWidth × videoHeight so
  // captureRef produces a 1:1 PNG with the output frame. We render at
  // (0, 0) with near-zero opacity — *not* opacity:0, which view-shot
  // sometimes reads as a fully-transparent bitmap; and *not* far-off-screen
  // (top:-100000), which view-shot has stopped capturing reliably on recent
  // RN/iOS combinations.
  summaryCapture: {
    position: "absolute",
    top: 0,
    left: 0,
    opacity: 0.01,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  summaryTitle: {
    fontSize: fontSize.md,
    fontWeight: "600",
    color: colors.text,
    marginBottom: spacing.xs,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  summaryLabel: {
    fontSize: fontSize.sm,
    color: colors.muted,
  },
  summaryValue: {
    fontSize: fontSize.sm,
    color: colors.text,
    fontWeight: "500",
    maxWidth: "60%",
  },
  section: {
    gap: spacing.sm,
  },
  sectionLabel: {
    fontSize: fontSize.xs,
    color: colors.muted,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  resolutionRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  resBtn: {
    flex: 1,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  resBtnActive: {
    backgroundColor: colors.primaryMuted,
    borderColor: colors.primaryBorder,
  },
  resBtnLocked: {
    opacity: 0.5,
  },
  resBtnText: {
    fontSize: fontSize.sm,
    color: colors.muted,
    fontWeight: "500",
  },
  resBtnTextActive: {
    color: colors.primary,
  },
  resBtnTextLocked: {
    color: colors.muted,
  },
  premiumBadge: {
    fontSize: 9,
    color: "#92400E",
    backgroundColor: "#FEF3C7",
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    marginTop: 2,
    overflow: "hidden",
  },
  progressSection: {
    gap: spacing.md,
    alignItems: "center",
  },
  progressText: {
    fontSize: fontSize.md,
    color: colors.text,
    fontWeight: "600",
  },
  progressBar: {
    width: "100%",
    height: 6,
    backgroundColor: colors.surfaceRaised,
    borderRadius: 3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: colors.primary,
    borderRadius: 3,
  },
  doneSection: {
    gap: spacing.lg,
    alignItems: "center",
  },
  doneText: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.success,
  },
  actionRow: {
    flexDirection: "row",
    gap: spacing.md,
    width: "100%",
  },
  saveBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.white,
  },
  shareBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  shareBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.text,
  },
  handoffSection: {
    width: "100%",
    gap: spacing.xs,
    alignItems: "center",
  },
  handoffBtn: {
    width: "100%",
    paddingVertical: 14,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  handoffBtnText: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.white,
  },
  handoffHint: {
    fontSize: fontSize.xs,
    color: colors.muted,
    textAlign: "center",
  },
  handoffProgress: {
    fontSize: fontSize.sm,
    color: colors.text,
    fontWeight: "600",
  },
  doneBtn: {
    paddingVertical: spacing.md,
  },
  doneBtnText: {
    fontSize: fontSize.sm,
    color: colors.muted,
    fontWeight: "500",
  },
  exportSection: {
    gap: spacing.md,
  },
  errorCard: {
    backgroundColor: "rgba(220, 38, 38, 0.1)",
    borderWidth: 1,
    borderColor: "rgba(220, 38, 38, 0.3)",
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: {
    fontSize: fontSize.sm,
    color: colors.destructive,
  },
  exportBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 16,
    alignItems: "center",
  },
  exportBtnPressed: {
    opacity: 0.85,
  },
  exportBtnDisabled: {
    opacity: 0.5,
  },
  exportBtnText: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.white,
  },
  adWaitText: {
    fontSize: fontSize.xs,
    color: colors.muted,
    marginTop: spacing.sm,
    textAlign: "center",
  },
  adRetrySection: {
    width: "100%",
    gap: spacing.sm,
    alignItems: "stretch",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    padding: spacing.lg,
  },
  adChoiceCard: {
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  adChoiceTitle: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.text,
    textAlign: "center",
  },
  adChoiceMessage: {
    fontSize: fontSize.sm,
    color: colors.muted,
    textAlign: "center",
    lineHeight: 20,
  },
  adChoicePrimaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  adChoicePrimaryText: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.white,
  },
  adChoiceSecondaryBtn: {
    backgroundColor: "#FEF3C7",
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  adChoiceSecondaryText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#92400E",
  },
  adChoiceCancelBtn: {
    paddingVertical: spacing.sm,
    alignItems: "center",
  },
  adChoiceCancelText: {
    fontSize: fontSize.sm,
    color: colors.muted,
    fontWeight: "500",
  },
});

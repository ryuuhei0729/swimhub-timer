import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useTranslation } from "react-i18next";
import { checkIsPremium } from "@swimhub-timer/shared";
import { useAuth } from "../contexts/AuthProvider";
import { useEditorStore } from "../stores/editor-store";
import {
  clearMeasureRequest,
  getMeasureRequest,
  useMeasureRequest,
} from "../stores/measure-request-store";
import { supabase } from "../lib/supabase";
import { ApiError } from "../lib/api-client";
import { hasActiveEntitlement } from "../lib/revenucat";
import { buildTimerHandoffRow } from "../lib/handoff/build-handoff-row";
import { HANDOFF_RESULT_URL_PREFIX } from "../lib/handoff/config";
import { openSwimHub } from "../lib/handoff/open-swimhub";
import { getTimerHandoffUploadUrls } from "../lib/handoff/swimhub-api";
import { getLocalFileSize, uploadFileWithProgress } from "../lib/handoff/upload-file";
import { extractVideoThumbnail } from "../lib/handoff/thumbnail";
import { exceedsHandoffVideoLimits } from "../lib/handoff/video-limits";
import { waitForPremiumReflection } from "../lib/handoff/wait-for-premium";

/** 書き出し完了画面に出す案内・選択肢のシート */
export type HandoffSheet = "login" | "premium" | "tooLarge" | "failed" | "notReflected";

/**
 * 書き出し完了画面から SwimHub へ計測結果を送る流れ (Contract B3 / B6)。
 * outputPath は書き出し済みの動画。計測の中身は editor-store から送る時点の値を読む。
 */
export function useSwimHubHandoff(outputPath: string | null) {
  const { t } = useTranslation();
  const router = useRouter();
  const { user, subscription, subscriptionResolved, refreshSubscription } = useAuth();
  const measureRequest = useMeasureRequest();
  const isPremium = checkIsPremium(subscription);

  const [sheet, setSheet] = useState<HandoffSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);

  const busyRef = useRef(false);
  // やり直しや購入待ちをまたいで同じ ID で送る (主キー重複は成功扱いなので二重にならない)
  const idRef = useRef<string | null>(null);
  const withVideoRef = useRef(true);
  const awaitingPurchaseRef = useRef(false);
  const isPremiumRef = useRef(isPremium);
  isPremiumRef.current = isPremium;

  const currentId = () => getMeasureRequest()?.requestId ?? (idRef.current ??= randomUUID());

  /**
   * busy の間は二重に動かさない。シートを閉じて処理を始める。
   * task が SwimHub を開く URL を返したら、状態を戻してから開く (開いたあとに画面の状態を触らない)。
   */
  const run = async (task: () => Promise<string | void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSheet(null);
    let urlToOpen: string | void = undefined;
    try {
      urlToOpen = await task();
    } catch {
      setSheet("failed");
    } finally {
      busyRef.current = false;
      setBusy(false);
      setUploadPercent(null);
    }
    if (urlToOpen) await openSwimHub(urlToOpen, t("handoff.swimHubNotInstalled"));
  };

  /** timer_handoffs に insert する。送れたら SwimHub を開く URL を返す。 */
  const insert = async (
    id: string,
    video: { videoPath: string; videoThumbnailPath: string | null } | null,
  ): Promise<string | void> => {
    const state = useEditorStore.getState();
    if (!supabase || state.finishTime === null) throw new Error("nothing to send");
    const row = buildTimerHandoffRow({
      id,
      splitTimes: state.splitTimes,
      raceDistance: state.raceDistance,
      finishTime: state.finishTime,
      finishMemo: state.finishMemo,
      videoPath: video?.videoPath ?? null,
      videoThumbnailPath: video?.videoThumbnailPath ?? null,
    });
    // クライアントにスキーマ型が付いていない (lib/supabase.ts) ため、行の型は never になる
    const { error } = await supabase.from("timer_handoffs").insert(row as never);
    // 23505 (主キー重複) は同じ ID で送り済みなので成功扱い
    if (error && error.code !== "23505") {
      if (error.code === "42501") {
        Alert.alert(t("handoff.accountCannotSend"));
        return;
      }
      throw new Error(error.message);
    }
    idRef.current = null;
    const url = getMeasureRequest()?.returnUrl ?? `${HANDOFF_RESULT_URL_PREFIX}${id}`;
    clearMeasureRequest();
    return url;
  };

  const uploadAndInsert = async (id: string): Promise<string | void> => {
    if (!outputPath) throw new Error("no exported video");
    const sizeBytes = await getLocalFileSize(outputPath);
    const durationSec = useEditorStore.getState().videoMetadata?.duration ?? 0;
    if (exceedsHandoffVideoLimits({ sizeBytes, durationSec })) {
      setSheet("tooLarge");
      return;
    }

    let urls;
    try {
      urls = await getTimerHandoffUploadUrls(id);
    } catch (e) {
      if (e instanceof ApiError && e.code === "PREMIUM_REQUIRED") {
        setSheet("premium");
        return;
      }
      throw e;
    }

    const thumbnailUri = await extractVideoThumbnail(outputPath);
    setUploadPercent(0);
    // 進捗は動画の分だけ (サムネイルは含めない)
    await uploadFileWithProgress({
      fileUri: outputPath,
      uploadUrl: urls.videoUploadUrl,
      contentType: "video/mp4",
      onProgress: (fraction) => setUploadPercent(Math.round(fraction * 100)),
    });
    if (thumbnailUri) {
      await uploadFileWithProgress({
        fileUri: thumbnailUri,
        uploadUrl: urls.thumbnailUploadUrl,
        contentType: "image/jpeg",
      });
    }
    return insert(id, {
      videoPath: urls.videoPath,
      videoThumbnailPath: thumbnailUri ? urls.thumbnailPath : null,
    });
  };

  const sendWithVideo = () => {
    withVideoRef.current = true;
    return run(() => uploadAndInsert(currentId()));
  };

  const sendWithoutVideo = () => {
    withVideoRef.current = false;
    return run(() => insert(currentId(), null));
  };

  /** 「SwimHub に送る」/「SwimHub に戻って反映」 */
  const send = () => {
    if (!user) {
      setSheet("login");
    } else if (subscriptionResolved && !isPremium) {
      setSheet("premium");
    } else {
      void sendWithVideo();
    }
  };

  const retry = () => (withVideoRef.current ? sendWithVideo() : sendWithoutVideo());

  /** ログインへ。書き出し済みの動画は、画面が作り直されても失われないよう editor-store に置く */
  const login = () => {
    setSheet(null);
    useEditorStore.getState().setExportedVideoPath(outputPath);
    router.push("/(auth)/login-method");
  };

  /** ログインせずに SwimHub へ戻る (要求を消して returnUrl を開く) */
  const returnWithoutLogin = () => {
    setSheet(null);
    const request = getMeasureRequest();
    clearMeasureRequest();
    if (request) void openSwimHub(request.returnUrl, t("handoff.swimHubNotInstalled"));
  };

  const upgrade = () => {
    setSheet(null);
    awaitingPurchaseRef.current = true;
    router.push("/(app)/paywall");
  };

  // paywall から戻ったとき: 購入・復元できていれば user_subscriptions への反映を待って動画付きで送る。
  // 購入せずに閉じたなら無料の案内シートをもう一度出す。
  const latest = useRef({ refreshSubscription, sendWithVideo });
  latest.current = { refreshSubscription, sendWithVideo };
  useFocusEffect(
    useCallback(() => {
      if (!awaitingPurchaseRef.current) return;
      awaitingPurchaseRef.current = false;
      void (async () => {
        if (!(await hasActiveEntitlement())) {
          setSheet("premium");
          return;
        }
        setBusy(true);
        const reflected = await waitForPremiumReflection(async () => {
          await latest.current.refreshSubscription();
          // 再取得の結果が描画に反映されるまで 1 回譲ってから読む
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          return isPremiumRef.current;
        });
        setBusy(false);
        if (reflected) await latest.current.sendWithVideo();
        else setSheet("notReflected");
      })();
    }, []),
  );

  return {
    /** 要求があるとき (SwimHub から計測を頼まれているとき) は主ボタンが「SwimHub に戻って反映」になる */
    hasMeasureRequest: measureRequest !== null,
    sheet,
    closeSheet: () => setSheet(null),
    busy,
    uploadPercent,
    send,
    sendWithoutVideo,
    retry,
    login,
    returnWithoutLogin,
    upgrade,
  };
}

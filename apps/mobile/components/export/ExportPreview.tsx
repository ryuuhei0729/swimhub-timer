import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { colors, spacing, radius, fontSize } from "../../lib/theme";

// iOS で Modal の onDismiss が来なかったときに「閉じた」と伝えるまでの待ち時間。
// fade の閉じアニメーション (約 300ms) より長くする。
const IOS_DISMISS_FALLBACK_MS = 600;

interface Props {
  /** 書き出した動画のパス。 */
  uri: string;
  /** 全画面プレビューの開閉。開いている間は呼び出し側が広告の表示を待たせる。 */
  onOpenChange?: (open: boolean) => void;
}

/**
 * 書き出し完了の行に出す小さなサムネイル。押すと書き出した動画を全画面で再生する。
 * VideoView は同時に1つだけ出す (1つの player を2つの VideoView に付けると Android で
 * 片方が黒くなる) ので、全画面を開いている間はサムネイル側を外す。
 */
export function ExportPreview({ uri, onOpenChange }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);

  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.muted = false;
  });

  // 呼び出し側に「開いている」と伝えたままかどうか。閉じた通知を1回だけにする。
  const reportedOpenRef = useRef(false);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const reportClosed = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (!reportedOpenRef.current) return;
    reportedOpenRef.current = false;
    onOpenChangeRef.current?.(false);
  }, []);

  // 開いたままアンマウントされても (広告待ち → 完了の切り替えなど)、呼び出し側を
  // 「開いている」のまま残さない。
  useEffect(() => reportClosed, [reportClosed]);

  const openPreview = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    setOpen(true);
    reportedOpenRef.current = true;
    onOpenChangeRef.current?.(true);
    player.currentTime = 0;
    player.play();
  }, [player]);

  const closePreview = useCallback(() => {
    player.pause();
    setOpen(false);
    if (Platform.OS === "ios") {
      // iOS は Modal が閉じ終わるまで「閉じた」と伝えない。閉じアニメーションの最中に
      // 呼び出し側が広告を出すと、閉じかけの画面と競合して表示に失敗し、その失敗は
      // 「広告を出せない → 視聴なしで保存を許可」に倒れる。通常は onDismiss が伝え、
      // 来なかったときだけこのタイマーが伝える。
      dismissTimerRef.current = setTimeout(reportClosed, IOS_DISMISS_FALLBACK_MS);
    } else {
      reportClosed();
    }
  }, [player, reportClosed]);

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        onPress={openPreview}
        accessibilityRole="button"
        accessibilityLabel={t("exportScreen.previewTap")}
        testID="export-preview-thumbnail"
      >
        <View style={styles.thumb} pointerEvents="none">
          {!open && (
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              nativeControls={false}
              contentFit="cover"
            />
          )}
          <View style={styles.playBadge}>
            <Ionicons name="play" size={16} color={colors.white} />
          </View>
        </View>
        <View style={styles.texts}>
          <Text style={styles.title}>{t("exportScreen.complete")}</Text>
          <Text style={styles.hint}>{t("exportScreen.previewTap")}</Text>
        </View>
      </Pressable>

      <Modal
        visible={open}
        animationType="fade"
        onRequestClose={closePreview}
        onDismiss={reportClosed}
      >
        <View style={styles.fullscreen}>
          {open && (
            <VideoView
              player={player}
              style={styles.fullscreenVideo}
              nativeControls
              contentFit="contain"
              fullscreenOptions={{ enable: false }}
              allowsPictureInPicture={false}
            />
          )}
          <Pressable
            style={[styles.closeBtn, { top: insets.top + spacing.sm }]}
            onPress={closePreview}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={t("common.close")}
            testID="export-preview-close"
          >
            <Ionicons name="close" size={22} color={colors.white} />
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  cardPressed: {
    opacity: 0.85,
  },
  thumb: {
    width: 112,
    aspectRatio: 16 / 9,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
  },
  playBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 2,
  },
  texts: {
    flex: 1,
    gap: spacing.xs,
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.success,
  },
  hint: {
    fontSize: fontSize.sm,
    color: colors.muted,
  },
  fullscreen: {
    flex: 1,
    backgroundColor: "#000",
    justifyContent: "center",
  },
  fullscreenVideo: {
    flex: 1,
  },
  closeBtn: {
    position: "absolute",
    right: spacing.lg,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
});

/**
 * 書き出しは「タイマーの PNG 連番を描く → FFmpeg でエンコードする」の2工程で、
 * それぞれが 0→100% を報告する。そのまま1本のバーに流すと 100% のあと 0% に戻って
 * 2周して見えるので、ここで1本の 0〜1 にまとめる。
 *
 * - 描画は 0〜OVERLAY_RENDER_SHARE、エンコードは残りを使う
 * - 描画が無い (または途中で失敗して drawtext に落ちた) ときは、エンコードが
 *   その時点の値から 1 までを使う
 * - 値は下がらない。HW エンコード失敗後の SW 再試行は 0 から報告し直すが、
 *   バーは追いつくまで止まるだけで戻らない
 */
export const OVERLAY_RENDER_SHARE = 0.3;

export interface ExportProgressTracker {
  /** PNG 連番の描画の進み (done / total コマ)。 */
  overlay: (done: number, total: number) => void;
  /** エンコード工程に入る。以後の encode() はここまでの値を起点にする。 */
  startEncode: () => void;
  /** エンコードの進み (0〜1)。 */
  encode: (fraction: number) => void;
}

export function createExportProgressTracker(
  onChange: (fraction: number) => void,
): ExportProgressTracker {
  let shown = 0;
  let encodeBase = 0;

  const emit = (value: number) => {
    if (!Number.isFinite(value)) return;
    const next = Math.min(Math.max(value, shown), 1);
    if (next === shown) return;
    shown = next;
    onChange(next);
  };

  return {
    overlay: (done, total) => {
      if (total > 0) emit((done / total) * OVERLAY_RENDER_SHARE);
    },
    startEncode: () => {
      encodeBase = shown;
    },
    encode: (fraction) => {
      const clamped = Math.min(Math.max(fraction, 0), 1);
      emit(encodeBase + clamped * (1 - encodeBase));
    },
  };
}

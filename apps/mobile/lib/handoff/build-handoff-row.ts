import { truncateToCentiseconds } from "@swimhub-timer/shared";
import type { SplitTime } from "@swimhub-timer/shared";

/** timer_handoffs.finish_memo の CHECK (500 文字以下。DB の char_length はコードポイントで数えるので、同じくコードポイントで切る。サロゲートペアは壊れないが、ZWJ でつないだ絵文字は途中で切れうる) */
const FINISH_MEMO_MAX_LENGTH = 500;

/** `timer_handoffs` に insert する行 (クライアントが指定できない列は含めない) */
export interface TimerHandoffRow {
  id: string;
  race_distance: number | null;
  finish_time: number;
  splits: { distance: number; split_time: number; memo: string }[];
  finish_memo: string | null;
  video_path: string | null;
  video_thumbnail_path: string | null;
}

interface BuildInput {
  id: string;
  splitTimes: readonly SplitTime[];
  raceDistance: number | null;
  finishTime: number;
  finishMemo: string;
  videoPath: string | null;
  videoThumbnailPath: string | null;
}

/**
 * editor-store の確定後の状態から受け渡しの行を作る。splitTimes にはゴール
 * (raceDistance と同じ距離) も入っているので除き、タイムは表示と同じ切り捨てにそろえる。
 */
export function buildTimerHandoffRow(input: BuildInput): TimerHandoffRow {
  return {
    id: input.id,
    race_distance: input.raceDistance,
    finish_time: truncateToCentiseconds(input.finishTime),
    splits: input.splitTimes
      .filter((s) => s.distance !== input.raceDistance)
      .map((s) => ({
        distance: s.distance,
        split_time: truncateToCentiseconds(s.time),
        memo: s.memo,
      })),
    finish_memo:
      Array.from(input.finishMemo.trim()).slice(0, FINISH_MEMO_MAX_LENGTH).join("") || null,
    video_path: input.videoPath,
    video_thumbnail_path: input.videoThumbnailPath,
  };
}

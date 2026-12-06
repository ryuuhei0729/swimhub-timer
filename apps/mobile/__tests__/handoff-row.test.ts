/**
 * timer-handoff Contract §1.1 / B2 — 受け渡しデータ (timer_handoffs の行) の組み立て。
 *  - 条件 25: ゴールを除き、finish_time と split_time を表示と同じ方法で切り捨て、メモ・距離を §1.1 の形にする
 *  - 条件 18 (timer 側): 1/1000 秒の端数を含む計測で、timer の表示と送る値が一致する
 *
 * 入力は editor-store の確定後の状態 (confirmCapturedMarks の結果)。splitTimes にはゴールも
 * raceDistance の距離で入っている (stores/editor-store.ts の confirmCapturedMarks 参照)。
 */
import { formatTime } from "@swimhub-timer/shared";
import { buildTimerHandoffRow } from "../lib/handoff/build-handoff-row";
import {
  buildRaceFromCapturedMarks,
  createCapturedMarks,
} from "../lib/capture/captured-marks";

const ID = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7";

function race100() {
  return {
    id: ID,
    raceDistance: 100,
    finishTime: 83.456,
    finishMemo: "タッチ流れた",
    splitTimes: [
      { distance: 25, time: 12.345, lapTime: null, memo: "浮き上がり遅い" },
      { distance: 50, time: 30.009, lapTime: null, memo: "" },
      { distance: 75, time: 56.55, lapTime: null, memo: "ターン" },
      // ゴール (raceDistance と同じ距離)
      { distance: 100, time: 83.456, lapTime: null, memo: "タッチ流れた" },
    ],
    videoPath: null,
    videoThumbnailPath: null,
  };
}

describe("buildTimerHandoffRow", () => {
  it("§1.1 の形: ゴールを除いたスプリット・切り捨て済みのタイム・メモ・距離", () => {
    expect(buildTimerHandoffRow(race100())).toEqual({
      id: ID,
      race_distance: 100,
      finish_time: 83.45,
      splits: [
        { distance: 25, split_time: 12.34, memo: "浮き上がり遅い" },
        { distance: 50, split_time: 30, memo: "" },
        { distance: 75, split_time: 56.55, memo: "ターン" },
      ],
      finish_memo: "タッチ流れた",
      video_path: null,
      video_thumbnail_path: null,
    });
  });

  it("ゴール (race_distance と同じ距離) は splits に入れない", () => {
    const row = buildTimerHandoffRow(race100());
    expect(row.splits.map((s) => s.distance)).not.toContain(100);
    expect(row.splits).toHaveLength(3);
  });

  it("ゴールだけの計測 (途中のスプリット無し) は splits が空配列", () => {
    const row = buildTimerHandoffRow({
      ...race100(),
      raceDistance: 50,
      finishTime: 28.123,
      splitTimes: [{ distance: 50, time: 28.123, lapTime: null, memo: "" }],
    });
    expect(row.splits).toEqual([]);
    expect(row.finish_time).toBe(28.12);
    expect(row.race_distance).toBe(50);
  });

  it("距離はそのまま送る (12.5m・75m など本体の種目に無い距離も丸めない)", () => {
    const row = buildTimerHandoffRow({
      ...race100(),
      raceDistance: 75,
      finishTime: 50.5,
      splitTimes: [
        { distance: 12.5, time: 6.789, lapTime: null, memo: "" },
        { distance: 75, time: 50.5, lapTime: null, memo: "" },
      ],
    });
    expect(row.race_distance).toBe(75);
    expect(row.splits).toEqual([{ distance: 12.5, split_time: 6.78, memo: "" }]);
  });

  it.each([[""], ["   "], ["\n\t "]])(
    "finish_memo が空・空白だけ (%j) なら null (v1.1 §7)",
    (finishMemo) => {
      expect(buildTimerHandoffRow({ ...race100(), finishMemo }).finish_memo).toBeNull();
    },
  );

  // DB の CHECK は char_length(finish_memo) <= 500 (コードポイントで数える)。超えると insert が失敗し続けるので、
  // 組み立てで 500 文字に切る。数え方を UTF-16 の単位 (String.length) にすると、絵文字などで
  // ①500 文字以下でも切られる ②サロゲートペアの途中で切れて壊れた文字列 (JSON で \ud83d のような孤立した
  // サロゲート) を送り、PostgreSQL がそれを受け付けずに insert が失敗する、の2つが起きる。
  describe("finish_memo の長さ (DB の CHECK: 500 文字以下)", () => {
    const codePoints = (s: string) => [...s].length;
    const hasLoneSurrogate = (s: string) =>
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

    it("500 文字を超えるメモは 500 文字に切って送る (先頭を残す)", () => {
      const memo = "あ".repeat(499) + "いう" + "え".repeat(100);
      const row = buildTimerHandoffRow({ ...race100(), finishMemo: memo });
      expect(row.finish_memo).toBe("あ".repeat(499) + "い");
    });

    it("ちょうど 500 文字はそのまま", () => {
      const memo = "a".repeat(500);
      expect(buildTimerHandoffRow({ ...race100(), finishMemo: memo }).finish_memo).toBe(memo);
    });

    it("絵文字を含む 500 文字以下のメモは切らない (文字数はコードポイントで数える)", () => {
      const memo = "😀".repeat(300); // 300 文字 (UTF-16 では 600 単位)
      expect(buildTimerHandoffRow({ ...race100(), finishMemo: memo }).finish_memo).toBe(memo);
    });

    it("絵文字を含む 500 文字超のメモは、文字の途中で切らずに 500 文字にする", () => {
      const memo = "a" + "😀".repeat(600);
      const out = buildTimerHandoffRow({ ...race100(), finishMemo: memo }).finish_memo!;
      expect(codePoints(out)).toBe(500);
      expect(hasLoneSurrogate(out)).toBe(false);
      expect(out).toBe("a" + "😀".repeat(499));
    });
  });

  it("動画のパスを渡したときはそのまま入れる", () => {
    const row = buildTimerHandoffRow({
      ...race100(),
      videoPath: `videos/u1/timer-handoff/${ID}.mp4`,
      videoThumbnailPath: `thumbnails/u1/timer-handoff/${ID}.jpg`,
    });
    expect(row.video_path).toBe(`videos/u1/timer-handoff/${ID}.mp4`);
    expect(row.video_thumbnail_path).toBe(`thumbnails/u1/timer-handoff/${ID}.jpg`);
  });

  it("クライアントが指定できない列 (user_id・expires_at・created_at・consumed_*) を含めない", () => {
    const row = buildTimerHandoffRow(race100()) as unknown as Record<string, unknown>;
    for (const key of ["user_id", "expires_at", "created_at", "consumed_at", "consumed_record_id"]) {
      expect(row).not.toHaveProperty(key);
    }
  });
});

describe("条件 18: 1/1000 秒の端数を含む計測で、timer の表示と送る値が一致する", () => {
  it.each([
    // [ラップ1, ゴール]
    [30.009, 60.001],
    [2.55, 83.456],
    [4.35, 59.999],
  ])("ラップ %s / ゴール %s", (lap, finish) => {
    const row = buildTimerHandoffRow({
      ...race100(),
      raceDistance: 50,
      finishTime: finish,
      splitTimes: [
        { distance: 25, time: lap, lapTime: null, memo: "" },
        { distance: 50, time: finish, lapTime: null, memo: "" },
      ],
    });
    // 本体の表示 (formatTime 相当) に戻したときに timer の表示と同じ
    expect(formatTime(row.finish_time)).toBe(formatTime(finish));
    expect(formatTime(row.splits[0]!.split_time)).toBe(formatTime(lap));
    // DB の numeric(10,2) に入れても丸めが起きない (= 1/100 秒単位にそろっている)
    expect(JSON.stringify(row.finish_time)).toMatch(/^\d+(\.\d{1,2})?$/);
    expect(JSON.stringify(row.splits[0]!.split_time)).toMatch(/^\d+(\.\d{1,2})?$/);
  });

  it("カメラ計測 (マークの動画時刻 − スタート) から作った値でも表示と一致する", () => {
    // スタート 1.2s、マーク 3.75s / 31.209s / 61.201s → 経過 2.55 / 30.009 / 60.001
    const race = buildRaceFromCapturedMarks(
      createCapturedMarks([3.75, 31.209, 61.201]).map((m, i) => ({
        ...m,
        distance: [25, 50, 100][i]!,
      })),
      1.2,
    )!;
    const row = buildTimerHandoffRow({
      id: ID,
      raceDistance: race.raceDistance,
      finishTime: race.finishTime,
      finishMemo: race.finishMemo,
      splitTimes: race.splitTimes,
      videoPath: null,
      videoThumbnailPath: null,
    });
    expect(row.splits.map((s) => formatTime(s.split_time))).toEqual(
      race.splitTimes.slice(0, -1).map((s) => formatTime(s.time)),
    );
    expect(formatTime(row.finish_time)).toBe(formatTime(race.finishTime));
    expect(row.splits.map((s) => s.split_time)).toEqual([2.55, 30]);
    expect(row.finish_time).toBe(60);
  });
});

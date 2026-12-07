/**
 * timer-handoff Contract B8 / 条件 36 — timer のコードは records / split_times に書き込まない。
 * 記録を作るのは本体 (SwimHub) だけで、timer は timer_handoffs に受け渡しデータを置くだけ。
 *
 * リポジトリ (mobile・shared・web・packages) のソースから、Supabase の `.from("records")` /
 * `.from("split_times")` を探す。書き込みだけでなく読み取りも timer には不要なので、テーブル名で禁止する。
 * 送信の流れのテスト (export-handoff-flow.test.tsx) でも、実行時に触れたテーブルを確かめている。
 */
import * as fs from "fs";
import * as path from "path";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SOURCE_DIRS = ["apps/mobile", "apps/shared", "apps/web/src", "packages"];
const SKIP_DIRS = new Set(["node_modules", "__tests__", ".next", ".expo", "dist", "build", "ios", "android"]);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs)$/;
const TABLE_ACCESS = /\.from\(\s*["'`](records|split_times)["'`]\s*\)/;

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (SOURCE_EXT.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
}

it("timer のソースに records / split_times へのアクセスが無い", () => {
  const files: string[] = [];
  for (const dir of SOURCE_DIRS) walk(path.join(REPO_ROOT, dir), files);
  expect(files.length).toBeGreaterThan(50); // 走査先を取り違えて 0 件で通らないように

  const offenders = files.flatMap((file) =>
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => TABLE_ACCESS.test(line))
      .map(({ i }) => `${path.relative(REPO_ROOT, file)}:${i + 1}`),
  );
  expect(offenders).toEqual([]);
});

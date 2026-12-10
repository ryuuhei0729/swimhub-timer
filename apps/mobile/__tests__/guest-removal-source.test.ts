/**
 * トラック1 (ゲスト廃止) Sprint Contract — ソースの走査で固定するもの (timer)。
 *   成功条件 4 : 本番コード (テストを除く) に
 *                guestMode|continueAsGuest|isGuest|enterGuestMode|exitGuestMode|guest-daily-limit|
 *                GuestExportIndicator|guestApiRequest|guestScanTimesheet|migrate-tokens|returnWithoutLogin が 0 件
 *   成功条件 5 : 削除した i18n キーの使用が web・mobile とも 0 件 (キーの一覧は require-login-i18n.test.ts と同じ)
 *   成功条件 10: supabase.auth.signOut の呼び出しはすべて { scope: "local" } を渡す (引数なし = global を呼ばない)
 *   D1         : editor-store の exportedVideoPath と、それを使う復帰処理を削除。到達不能の welcome.tsx と Screen 宣言を削除。
 *                mobile の lib/guest-daily-limit.ts と apps/shared/utils/guest-daily-limit.ts を削除
 *
 * 走査先は mobile の本番コードと、mobile が読む apps/shared・packages/i18n。
 * テスト (__tests__・*.test.*)・jest の設定・ネイティブのディレクトリ・.maestro は対象外。
 * 前例: no-records-write.test.ts (同じ走査のしかた)。
 */
import * as fs from "fs";
import * as path from "path";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const MOBILE_ROOT = path.join(REPO_ROOT, "apps/mobile");
const SOURCE_DIRS = ["apps/mobile", "apps/shared", "packages/i18n"];
const SKIP_DIRS = new Set([
  "node_modules",
  "__tests__",
  "__mocks__",
  ".expo",
  ".maestro",
  "dist",
  "build",
  "ios",
  "android",
]);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs)$/;
const NON_PRODUCTION_FILE = /(\.(test|spec)\.|^jest\.|Harness\.tsx?$)/;

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (SOURCE_EXT.test(entry.name) && !NON_PRODUCTION_FILE.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
}

function productionFiles(): string[] {
  const files: string[] = [];
  for (const dir of SOURCE_DIRS) walk(path.join(REPO_ROOT, dir), files);
  return files;
}

/** pattern に一致する行を「ファイル:行」で返す */
function offendersOf(pattern: RegExp, files = productionFiles()): string[] {
  return files.flatMap((file) =>
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => pattern.test(line))
      .map(({ i }) => `${path.relative(REPO_ROOT, file)}:${i + 1}`),
  );
}

it("走査先を取り違えて 0 件で通らないように、本番コードを十分な数だけ集めている", () => {
  const files = productionFiles();
  expect(files.length).toBeGreaterThan(80);
  expect(files.some((f) => f.endsWith(path.join("apps/mobile/app/_layout.tsx")))).toBe(true);
  expect(files.some((f) => f.endsWith(path.join("packages/i18n/src/locales/ja.ts")))).toBe(true);
  expect(files.some((f) => f.includes(`${path.sep}__tests__${path.sep}`))).toBe(false);
});

describe("成功条件 4: ゲストの識別子が本番コードに無い", () => {
  const CONDITION_4 =
    /guestMode|continueAsGuest|isGuest|enterGuestMode|exitGuestMode|guest-daily-limit|GuestExportIndicator|guestApiRequest|guestScanTimesheet|migrate-tokens|returnWithoutLogin/;

  it("契約の rg パターンに一致する行が 0 件", () => {
    expect(offendersOf(CONDITION_4)).toEqual([]);
  });
});

describe("D1: 削除するファイル・状態", () => {
  it.each([
    "apps/mobile/lib/guest-daily-limit.ts",
    "apps/shared/utils/guest-daily-limit.ts",
    "apps/mobile/app/(auth)/welcome.tsx",
  ])("%s が無い", (file) => {
    expect(fs.existsSync(path.join(REPO_ROOT, file))).toBe(false);
  });

  it("(auth)/_layout.tsx に welcome の Screen 宣言が無い", () => {
    const layout = fs.readFileSync(path.join(MOBILE_ROOT, "app/(auth)/_layout.tsx"), "utf8");
    expect(layout).not.toMatch(/name=["']welcome["']/);
  });

  it("editor-store の exportedVideoPath (書き出し済み動画への復帰の印) を使うコードが無い", () => {
    expect(offendersOf(/exportedVideoPath|setExportedVideoPath/)).toEqual([]);
  });

  it("書き出し完了画面のログインのシート (sheet \"login\") が無い", () => {
    expect(offendersOf(/["']login["']\s*\|/)).toEqual([]);
    expect(offendersOf(/sheet\s*===\s*["']login["']|setSheet\(\s*["']login["']\s*\)/)).toEqual([]);
  });
});

describe("成功条件 5: 削除した i18n キーをコードが使っていない (web・mobile)", () => {
  const DELETED_KEYS = [
    "auth.continueAsGuest",
    "auth.guestMode",
    "auth.guestLimitHint",
    "auth.guestRegisterHint",
    // 削除した welcome.tsx だけが使っていた (PM が追加で削除)
    "auth.welcome.getStarted",
    "auth.welcome.login",
    "exportScreen.dailyLimitGuest",
    "exportScreen.remainingCount",
    "paywall.loginToUpgrade",
    "guestExportIndicator.remainingCount",
    "guestExportIndicator.register",
    "guestExportIndicator.registerLabel",
    "guestExportIndicator.limitReached",
    "planComparison.columnGuest",
    "planComparison.valueExportGuest",
    "planComparison.valueResolutionGuest",
    "planComparison.valueSplitsGuest",
    "planComparison.valueWatermarkGuest",
    "planComparison.valueAdsGuest",
    "planFeature.exportGuestValue",
    "planFeature.resolutionGuestValue",
    "planFeature.splitsGuestValue",
    "planFeature.watermarkGuestValue",
    "planFeature.adsGuestValue",
    "handoff.returnWithoutLogin",
    "handoff.loginRequiredTitle",
    "handoff.loginRequiredMessage",
    "handoff.login",
  ];

  it("キーを引用符で囲んだ文字列 (\"ns.key\") が web・mobile のコードに 0 件", () => {
    const files: string[] = [];
    walk(path.join(REPO_ROOT, "apps/mobile"), files);
    walk(path.join(REPO_ROOT, "apps/web/src"), files);
    expect(files.some((f) => f.includes(`${path.sep}apps${path.sep}web${path.sep}`))).toBe(true);
    const escaped = DELETED_KEYS.map((k) => k.replace(/\./g, "\\."));
    const pattern = new RegExp(`["'\`](${escaped.join("|")})["'\`]`);
    expect(offendersOf(pattern, files)).toEqual([]);
  });
});

describe("成功条件 10: signOut は local だけ", () => {
  it("auth.signOut( の呼び出しはすべて同じ行で { scope: \"local\" } を渡す (引数なし・global が無い)", () => {
    const files = productionFiles().filter((f) => f.startsWith(MOBILE_ROOT));
    const calls = files.flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => ({ line, at: `${path.relative(REPO_ROOT, file)}:${i + 1}` }))
        .filter(({ line }) => /\.auth\.signOut\(/.test(line)),
    );
    // 呼び出しが1つも見つからなければ走査を取り違えている
    expect(calls.length).toBeGreaterThan(0);
    const notLocal = calls
      .filter(({ line }) => !/\.auth\.signOut\(\s*\{\s*scope:\s*["']local["']\s*\}\s*\)/.test(line))
      .map(({ at }) => at);
    expect(notLocal).toEqual([]);
  });
});

/**
 * トラック1 (ゲスト廃止) Sprint Contract 成功条件 5 — i18n キーの追加と削除 (timer)。
 *  - 新規キー (契約の「i18n キー」の表) が5ロケール (ja/en/de/ko/zh) にあり、空でない。ja は契約の文言どおり
 *  - 製品名「SwimHub」は訳さない (measureRequestLoginNotice は全ロケールで「SwimHub」を含む)
 *  - 削除したキーは5ロケールのどれにも無い
 *  - web が使っているキーは残す (契約: 消す前に rg で実測。QA が 2026-12-07 に apps/web/src を rg した結果)
 *
 * 5ロケールのキーの過不足そのものは型 (各ロケールが TranslationShape) で検証される。
 * 削除したキーの「使用」が web・mobile のコードに残っていないことは guest-removal-source.test.ts で確かめる。
 */
import { i18nResources, supportedLocales } from "@swimhub-timer/i18n";

type Locale = (typeof supportedLocales)[number];

/** "a.b.c" のキーをロケールの翻訳から引く。無ければ undefined */
function lookup(locale: Locale, key: string): unknown {
  let node: unknown = i18nResources[locale].translation;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object" || !(part in node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

it("ロケールは ja/en/de/ko/zh の5つ (取り違えて0件で通らないように)", () => {
  expect([...supportedLocales].sort()).toEqual(["de", "en", "ja", "ko", "zh"]);
});

describe("新規キー (契約の表)", () => {
  const NEW_KEYS_JA: [string, string][] = [
    ["auth.getStarted.haveAccount", "アカウントをお持ちの方は"],
    ["auth.getStarted.loginLink", "ログイン"],
    ["handoff.measureRequestLoginNotice", "SwimHub から計測を頼まれています。ログインすると続けられます"],
  ];

  it.each(NEW_KEYS_JA)("ja: %s = 「%s」", (key, text) => {
    expect(lookup("ja", key)).toBe(text);
  });

  const cases = supportedLocales.flatMap((locale) =>
    NEW_KEYS_JA.map(([key]) => [locale, key] as [Locale, string]),
  );
  it.each(cases)("%s: %s があり、空でない", (locale, key) => {
    const value = lookup(locale, key);
    expect(typeof value).toBe("string");
    expect((value as string).trim()).not.toBe("");
  });

  it.each(supportedLocales)(
    "%s: handoff.measureRequestLoginNotice は製品名「SwimHub」を訳さずに含む",
    (locale) => {
      expect(lookup(locale, "handoff.measureRequestLoginNotice")).toEqual(
        expect.stringContaining("SwimHub"),
      );
    },
  );

  it("キャンセルのリンクは既存の handoff.cancelAndReturn (キャンセルして戻る) を使う", () => {
    expect(lookup("ja", "handoff.cancelAndReturn")).toBe("キャンセルして戻る");
  });
});

describe("削除したキー (ゲスト用・ログインのシート)", () => {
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
  const cases = supportedLocales.flatMap((locale) =>
    DELETED_KEYS.map((key) => [locale, key] as [Locale, string]),
  );

  it.each(cases)("%s: %s が無い", (locale, key) => {
    expect(lookup(locale, key)).toBeUndefined();
  });
});

describe("残すキー (web または free 向けの mobile が使う)", () => {
  const KEPT_KEYS = [
    // timer web が使う (UserMenu・VideoImporter・ExportDialog・SplitsPanel)
    "auth.planGuest",
    "auth.loginToStart",
    "splits.loginToRecordMore",
    // free の upsell (書き出し画面)
    "guestExportIndicator.upsellText",
    "guestExportIndicator.upsellLabel",
    // free と premium の列
    "planComparison.columnFree",
    "planComparison.columnPremium",
    "planFeature.exportFreeValue",
    "planFeature.exportPremiumValue",
  ];
  const cases = supportedLocales.flatMap((locale) =>
    KEPT_KEYS.map((key) => [locale, key] as [Locale, string]),
  );

  it.each(cases)("%s: %s は残っている", (locale, key) => {
    expect(typeof lookup(locale, key)).toBe("string");
  });
});

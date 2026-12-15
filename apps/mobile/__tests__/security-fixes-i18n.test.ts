/**
 * Sprint Contract (2026-12-11 セキュリティ修正) の i18n キー (timer。@swimhub-timer/i18n は web と mobile の共通)。
 *   F6-6: auth.deepLinkAlreadyLoggedIn.{title,message} が5ロケール (ja/en/de/ko/zh) にある
 *   F7-6: auth.guardianNotAllowed.{title,description} が5ロケールにある
 *   F6-5 (v2): auth.errors.deepLinkFailed が5ロケールにある
 *   用語 (PM の裁定): 保護者アカウントは swim-hub の auth.guardianAppOnly に揃える
 *         (en「Parent account」、de「Elternkonto」、zh「家长账户」。ja・ko は swim-hub の ja・ko と同じ語)
 *
 * 5ロケールのキーの過不足そのものは型 (各ロケールが TranslationShape) でも検証されるが、
 * 空文字や ja のコピーのままの訳は型では分からないので、ここで確かめる。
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

const KEYS = [
  "auth.deepLinkAlreadyLoggedIn.title",
  "auth.deepLinkAlreadyLoggedIn.message",
  "auth.guardianNotAllowed.title",
  "auth.guardianNotAllowed.description",
  // F6-5 (v2): 失敗の Alert の本文。scanner の auth.errors.deepLinkFailed に揃える
  "auth.errors.deepLinkFailed",
] as const;

it("ロケールは ja/en/de/ko/zh の5つ (取り違えて0件で通らないように)", () => {
  expect([...supportedLocales].sort()).toEqual(["de", "en", "ja", "ko", "zh"]);
});

describe("F6-6・F7-6: キーが5ロケールにあり、空でない", () => {
  const cases = supportedLocales.flatMap((locale) => KEYS.map((key) => [locale, key] as [Locale, string]));
  it.each(cases)("%s: %s", (locale, key) => {
    const value = lookup(locale, key);
    expect(typeof value).toBe("string");
    expect((value as string).trim()).not.toBe("");
  });
});

describe("F6-6・F7-6: ja 以外は訳されている (ja の文言のコピーではない)", () => {
  const cases = supportedLocales
    .filter((locale) => locale !== "ja")
    .flatMap((locale) => KEYS.map((key) => [locale, key] as [Locale, string]));
  it.each(cases)("%s: %s は ja と違う", (locale, key) => {
    expect(lookup(locale, key)).toEqual(expect.any(String));
    expect(lookup(locale, key)).not.toBe(lookup("ja", key));
  });
});

describe("用語: 保護者アカウントの呼び方は swim-hub の auth.guardianAppOnly に揃える", () => {
  const TERM: Record<Locale, RegExp> = {
    ja: /保護者アカウント/,
    en: /parent account/i,
    // swim-hub の de は複数形「Elternkonten」も使うので語幹で見る
    de: /Elternkont/,
    ko: /보호자 계정/,
    zh: /家长账户/,
  };
  it.each(supportedLocales)("%s: auth.guardianNotAllowed の title か description にその語がある", (locale) => {
    const text = `${String(lookup(locale, "auth.guardianNotAllowed.title"))} ${String(
      lookup(locale, "auth.guardianNotAllowed.description"),
    )}`;
    expect(text).toMatch(TERM[locale]);
  });
});

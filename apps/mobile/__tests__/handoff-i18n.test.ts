/**
 * timer-handoff Contract B9 / 条件 38 (timer 側) — 追加した文言。
 *  - 5 ロケールに揃っていること (キーの過不足) は型チェックで検証する (各ロケールは TranslationShape 型)
 *  - ここでは Contract が文言を指定しているもの (日本語) と、製品名が「SwimHub Timer」であることを確かめる
 *  - トラック1 (ゲスト廃止) で、ログインのシートの文言 (loginRequiredTitle・loginRequiredMessage・login・
 *    returnWithoutLogin) は削除し、get-started の1行 (measureRequestLoginNotice) を足した。
 *    削除・追加が5ロケールに揃っていることは require-login-i18n.test.ts で確かめる
 */
import { i18nResources, supportedLocales } from "@swimhub-timer/i18n";

type Messages = Record<string, unknown>;
function handoffOf(locale: (typeof supportedLocales)[number]): Record<string, string> {
  const translation = i18nResources[locale].translation as unknown as Messages;
  return translation.handoff as Record<string, string>;
}

describe("handoff の文言 (ja): Contract が指定した文言", () => {
  const ja = () => handoffOf("ja");

  it.each([
    ["sendToSwimHub", "SwimHub に送る"],
    ["sendToSwimHubHint", "SwimHub で大会と種目を選んで保存します"],
    ["premiumVideoTitle", "動画の添付は Premium 会員限定です"],
    ["premiumVideoMessage", "タイムとスプリットは無料で SwimHub に送れます"],
    ["upgradeToPremium", "Premium にアップグレード"],
    ["sendWithoutVideo", "動画なしで送る"],
    ["retry", "やり直す"],
    ["accountCannotSend", "このアカウントでは送れません"],
    ["returnToSwimHub", "SwimHub に戻って反映"],
    ["measuringForSwimHub", "SwimHub から計測中"],
    ["cancelAndReturn", "キャンセルして戻る"],
    ["measureRequestLoginNotice", "SwimHub から計測を頼まれています。ログインすると続けられます"],
  ])("handoff.%s = 「%s」", (key, text) => {
    expect(ja()[key]).toBe(text);
  });

  it.each([
    "premiumNotReflected",
    "videoTooLarge",
    "uploading",
    "uploadFailed",
    "swimHubNotInstalled",
  ])("handoff.%s がある (空でない)", (key) => {
    expect(typeof ja()[key]).toBe("string");
    expect(ja()[key]!.trim()).not.toBe("");
  });

  it("進捗の文言は {{percent}} を埋め込む", () => {
    expect(ja().uploading).toContain("{{percent}}");
  });
});

describe("handoff の文言 (全ロケール)", () => {
  it.each(supportedLocales)("%s: 進捗の文言は {{percent}} を埋め込む", (locale) => {
    expect(handoffOf(locale).uploading).toContain("{{percent}}");
  });

  it.each(supportedLocales)(
    "%s: timer の製品名は「SwimHub Timer」と書く (SwimHubTimer・Swimhub Timer などにしない)",
    (locale) => {
      for (const text of Object.values(handoffOf(locale))) {
        const mentions = text.match(/swim\s*hub\s*timer/gi) ?? [];
        for (const m of mentions) expect(m).toBe("SwimHub Timer");
      }
    },
  );
});

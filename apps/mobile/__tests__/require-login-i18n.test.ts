/**
 * トラック1 (ゲスト廃止) Sprint Contract 成功条件 5 — i18n キーの追加と削除 (timer)。
 *  - 新規キー (契約の「i18n キー」の表) が5ロケール (ja/en/de/ko/zh) にあり、空でない。ja は契約の文言どおり
 *  - 製品名「SwimHub」は訳さない (measureRequestLoginNotice は全ロケールで「SwimHub」を含む)
 *  - 削除したキーは5ロケールのどれにも無い
 *  - web が使っているキーは残す (契約: 消す前に rg で実測。QA が 2026-12-07 に apps/web/src を rg した結果)
 *
 * 5ロケールのキーの過不足そのものは型 (各ロケールが TranslationShape) で検証される。
 * 削除したキーの「使用」が web・mobile のコードに残っていないことは guest-removal-source.test.ts で確かめる。
 *
 * 2026-12-10 ログインと新規登録の入口を1画面にまとめる Sprint Contract (swim-hub/docs/specs/auth-entry.md) で更新:
 *  - トラック1 で足した auth.getStarted.haveAccount / loginLink (「アカウントをお持ちの方は ログイン」) は、
 *    行き来のリンクを無くすので「新規キー」から外し、「入口の統合で消すキー」に移した
 *  - 末尾の describe「入口の統合」: 契約 4 章のキー (auth.entry.* / auth.emailAuth.*) が5ロケールにあり訳されている、
 *    登録済みのメールで新規登録したときの文言 (auth.errors.alreadyRegistered) を「既に登録されています」に直す (成功条件 8・19)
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

describe("入口の統合 (auth-entry 契約 4 章・成功条件 8・19)", () => {
  // 契約 2 章の文言。タイトルは変数を使わずアプリごとに書く (common.appName と同じ正式名)
  const ENTRY_KEYS_JA: [string, string][] = [
    ["auth.entry.title", "SwimHub Timer"], // 入口のタイトルはアプリ名だけ (2026-12-11 に「へようこそ」を外した)
    ["auth.entry.withApple", "Appleで続ける"],
    ["auth.entry.withGoogle", "Googleで続ける"],
    ["auth.entry.withEmail", "メールアドレスで続ける"],
    ["auth.entry.crossAppNotice", "1つのアカウントで、SwimHub・Scanner・Timer すべてのアプリをご利用いただけます"],
    ["auth.emailAuth.title", "メールアドレスで続ける"],
    ["auth.emailAuth.tabLogin", "ログイン"],
    ["auth.emailAuth.tabSignup", "新規登録"],
    ["auth.emailAuth.submitLogin", "ログイン"],
    ["auth.emailAuth.submitSignup", "アカウントを作成"],
    ["auth.emailAuth.backToLogin", "ログインに戻る"],
  ];
  const OTHER_LOCALES = supportedLocales.filter((l) => l !== "ja");

  it.each(ENTRY_KEYS_JA)("ja: %s = 「%s」", (key, text) => {
    expect(lookup("ja", key)).toBe(text);
  });

  const translated = OTHER_LOCALES.flatMap((locale) =>
    // auth.entry.title はアプリ名 (ブランド名) なので訳さず全ロケールで同じ
    ENTRY_KEYS_JA.filter(([key]) => key !== "auth.entry.title").map(([key, ja]) => [locale, key, ja] as [Locale, string, string]),
  );
  it.each(translated)("%s: %s があり、空でなく、ja のままではない (訳されている)", (locale, key, ja) => {
    const value = lookup(locale, key);
    expect(typeof value).toBe("string");
    expect((value as string).trim()).not.toBe("");
    expect(value).not.toBe(ja);
  });

  it.each(supportedLocales)("%s: タイトルは正式名「SwimHub Timer」を訳さずに含み、略称 (SH Timer) を使わない", (locale) => {
    const title = lookup(locale, "auth.entry.title") as string;
    expect(title).toEqual(expect.stringContaining("SwimHub Timer"));
    expect(title).not.toMatch(/\bSH\b/);
    // タイトルはアプリ名だけ (common.appName と同じ。2026-12-11 に「へようこそ」を外した)
    expect(title).toBe(lookup(locale, "common.appName"));
  });

  it.each(supportedLocales)("%s: 3アプリの案内は製品名 SwimHub・Scanner・Timer を訳さずに含む", (locale) => {
    const notice = lookup(locale, "auth.entry.crossAppNotice") as string;
    for (const name of ["SwimHub", "Scanner", "Timer"]) {
      expect(notice).toEqual(expect.stringContaining(name));
    }
  });

  it("「直近で利用」は今のキー auth.loginMethod.lastUsed をそのまま使う (5ロケールに残っている)", () => {
    for (const locale of supportedLocales) {
      expect(typeof lookup(locale, "auth.loginMethod.lastUsed")).toBe("string");
    }
    expect(lookup("ja", "auth.loginMethod.lastUsed")).toBe("直近で利用");
  });

  describe("成功条件 8: 登録済みのメールで新規登録したときの文言 (auth.errors.alreadyRegistered)", () => {
    // 直す前の文言。「アカウントの作成に失敗しました」では、登録済みであることが伝わらない
    const OLD_FAILURE_TEXT: Record<Locale, string> = {
      ja: "アカウントの作成に失敗しました。入力内容を確認してから再度お試しください。",
      en: "Account creation failed. Please check your input and try again.",
      de: "Kontoerstellung fehlgeschlagen. Bitte prüfen Sie Ihre Eingabe und versuchen Sie es erneut.",
      ko: "계정 생성에 실패했습니다. 입력 내용을 확인한 후 다시 시도해 주세요.",
      zh: "账户创建失败。请检查输入内容后重试。",
    };

    it("ja は「このメールアドレスは既に登録されています」で始まる", () => {
      expect(lookup("ja", "auth.errors.alreadyRegistered")).toMatch(/^このメールアドレスは既に登録されています/);
    });

    it("en は already registered を伝える", () => {
      expect(lookup("en", "auth.errors.alreadyRegistered")).toMatch(/already registered/i);
    });

    it.each(supportedLocales)("%s: 直す前の「アカウントの作成に失敗しました」ではない", (locale) => {
      const value = lookup(locale, "auth.errors.alreadyRegistered");
      expect(typeof value).toBe("string");
      expect((value as string).trim()).not.toBe("");
      expect(value).not.toBe(OLD_FAILURE_TEXT[locale]);
    });
  });

  describe("入口の統合で消すキー (消した画面・行き来のリンクだけが使っていた)", () => {
    const RETIRED_KEYS = [
      // 旧 get-started (「アカウント作成」画面)。crossAppNotice は auth.entry.crossAppNotice へ移す
      "auth.getStarted",
      // 旧 login-method (「ログイン」画面)。lastUsed だけは残す
      "auth.loginMethod.title",
      "auth.loginMethod.subtitle",
      "auth.loginMethod.withApple",
      "auth.loginMethod.withGoogle",
      "auth.loginMethod.withEmail",
      "auth.loginMethod.noAccount",
      "auth.loginMethod.signup",
      // 旧 email-login・email-signup の題
      "auth.emailLogin",
      "auth.emailSignup",
      // web の login ページの中の切り替え (「アカウントをお持ちでない方はこちら」)
      "auth.switchToSignUp",
      "auth.switchToSignIn",
    ];
    const cases = supportedLocales.flatMap((locale) =>
      RETIRED_KEYS.map((key) => [locale, key] as [Locale, string]),
    );
    it.each(cases)("%s: %s が無い", (locale, key) => {
      expect(lookup(locale, key)).toBeUndefined();
    });
  });
});

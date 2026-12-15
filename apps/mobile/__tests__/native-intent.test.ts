/**
 * app/+native-intent.tsx の redirectSystemPath — 認証メールのリンクを "/" に読み替える (Phase B の差し戻し)。
 *
 * 背景 (QA Phase B の iOS シミュレータで2回再現): swimhubtimer://auth/callback はアプリ内にルートが無く、
 * Expo Router が「Unmatched Route」を出して止まった。未ログインでパスワード再設定のリンクを開くと verifyOtp は
 * 成功するのに再設定画面へ移らず、ログイン中にリンクを断った後も Unmatched に取り残された。
 *
 * 決まり (main の起動中の計測依頼の扱いと合わせた後):
 *  - 起動中 (initial: false) に届いた計測要求 (swimhubtimer://measure?…) は null (遷移させない。MeasureLinkHandler が扱う)。
 *    起動時 (initial: true) の計測要求はそのまま返す
 *  - auth/callback を含む URL (クエリ・フラグメント付き、recovery / magiclink / signup / code / #error) は "/" に読み替える
 *  - それ以外は変えない
 * リンクの中身は app/_layout.tsx の completeAuthDeepLink が Linking から元の URL で受けるので、ここでは扱わない。
 * Expo Router が渡す path はスキーム付きの URL のことも "/" 始まりのパスのこともあるので、両方の形で確かめる。
 */
import { redirectSystemPath } from "../app/+native-intent";

const REQUEST_ID = "0d9f8e7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f";
const RETURN_URL = encodeURIComponent(`swimhub://timer-result/${REQUEST_ID}`);

describe("auth/callback を含む URL は / に読み替える", () => {
  const AUTH_CALLBACK_URLS: [string, string][] = [
    ["パスワード再設定 (token_hash・recovery)", "swimhubtimer://auth/callback?token_hash=abc123&type=recovery"],
    ["メールのログイン (token_hash・magiclink)", "swimhubtimer://auth/callback?token_hash=abc123&type=magiclink"],
    ["登録の確認 (token_hash・signup)", "swimhubtimer://auth/callback?token_hash=abc123&type=signup"],
    ["Google・Apple (PKCE の code)", "swimhubtimer://auth/callback?code=pkce-code-001"],
    ["フラグメントのトークン", "swimhubtimer://auth/callback#access_token=at&refresh_token=rt&type=recovery"],
    ["期限切れ (#error)", "swimhubtimer://auth/callback#error=access_denied&error_code=otp_expired"],
    ["クエリとフラグメントの両方", "swimhubtimer://auth/callback?type=recovery#error=access_denied"],
    ["クエリ無し", "swimhubtimer://auth/callback"],
    ["スラッシュ3つ (シミュレータで Unmatched に出た形)", "swimhubtimer:///auth/callback?token_hash=abc123&type=recovery"],
    ["/ 始まりのパス (recovery)", "/auth/callback?token_hash=abc123&type=recovery"],
    ["/ 始まりのパス (code)", "/auth/callback?code=pkce-code-001"],
    ["/ 始まりのパス (フラグメント)", "/auth/callback#error=access_denied"],
  ];

  it.each(AUTH_CALLBACK_URLS)("%s: 起動時 (initial: true) は / になる", (_label, path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe("/");
  });

  it.each(AUTH_CALLBACK_URLS)("%s: 起動中 (initial: false) も / になる", (_label, path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe("/");
  });
});

describe("計測要求は、起動時はそのまま、起動中は null (遷移させない)", () => {
  const MEASURE_URLS: [string, string][] = [
    ["スキーム付き", `swimhubtimer://measure?requestId=${REQUEST_ID}&distance=100&returnUrl=${RETURN_URL}`],
    ["/ 始まりのパス", `/measure?requestId=${REQUEST_ID}&distance=100&returnUrl=${RETURN_URL}`],
  ];

  it.each(MEASURE_URLS)("%s: 起動時 (initial: true) はそのまま返す", (_label, path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe(path);
  });

  it.each(MEASURE_URLS)("%s: 起動中 (initial: false) は null", (_label, path) => {
    expect(redirectSystemPath({ path, initial: false })).toBeNull();
  });
});

describe("auth/callback と起動中の計測要求以外の URL は変えない", () => {
  const OTHER_URLS: [string, string][] = [
    ["ホーム", "/"],
    ["エディタ", "swimhubtimer://editor"],
    ["パスワード再設定の画面そのもの", "/reset-password"],
    ["開発ビルドの接続", "swimhubtimer://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8098"],
  ];

  it.each(OTHER_URLS)("%s: 起動時もそのまま返す", (_label, path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe(path);
  });

  it.each(OTHER_URLS)("%s: 起動中もそのまま返す", (_label, path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe(path);
  });
});

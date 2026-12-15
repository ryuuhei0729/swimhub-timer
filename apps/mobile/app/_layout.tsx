import { useEffect, useRef } from "react";
import { I18nProvider } from "../providers/I18nProvider";
import { View, ActivityIndicator, StyleSheet, Alert } from "react-native";
import * as Linking from "expo-linking";
import { Slot, useNavigationContainerRef, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Font from "expo-font";
import { ChakraPetch_700Bold } from "@expo-google-fonts/chakra-petch";
import * as ScreenOrientation from "expo-screen-orientation";
import { AuthProvider, useAuth } from "../contexts/AuthProvider";
import { supabase } from "../lib/supabase";
import { isEmailOtpLinkType, claimOAuthCode } from "../lib/google-auth";
import { setPasswordRecoveryPending, usePasswordRecoveryPending } from "../lib/passwordRecovery";
import { colors } from "../lib/theme";
import i18n from "../lib/i18n";
import { localizeAuthError } from "../utils/authErrorLocalizer";
import { ensureAdsReady } from "../lib/ads/ads-sdk";
import { checkIsPremium } from "@swimhub-timer/shared";
import { parseMeasureUrl } from "../lib/handoff/measure-url";
import { saveMeasureRequest } from "../stores/measure-request-store";
import {
  createWarmMeasureLinkHandler,
  hasEditingRoute,
  isMeasureLink,
} from "../lib/handoff/measure-link";
import { useEditorStore } from "../stores/editor-store";

/**
 * 起動時 (cold start) に届いた SwimHub からの計測要求 (swimhubtimer://measure) を検証して保存する。
 * ログイン状態には関係なく保存するので、ログイン画面に送られても要求は失われない。
 * 起動中 (warm) に届いた要求は MeasureLinkHandler が扱う (編集中なら確認してから切り替える)。
 */
function receiveColdStartMeasureUrl(url: string): void {
  const request = parseMeasureUrl(url);
  if (request) saveMeasureRequest(request);
}

/** ログイン中か。取得に失敗 (エラー・例外) したときはログイン中とみなす */
async function hasSession(): Promise<boolean> {
  if (!supabase) return true;
  try {
    const { data, error } = await supabase.auth.getSession();
    return !!error || !!data.session;
  } catch {
    return true;
  }
}

function alertDeepLinkFailed(): void {
  Alert.alert(i18n.t("common.error"), i18n.t("auth.errors.deepLinkFailed"));
}

/**
 * Completes auth deep links (email confirmation / password reset).
 *
 * Supabase's email templates now emit `swimhubtimer://auth/callback?token_hash=…&type=…`
 * (project-wide setting) — this is checked first and verified via verifyOtp,
 * which works for both signup confirmation and password recovery. `type`
 * itself tells us the flow, so no extra query marker is needed on redirectTo.
 *
 * `?code=…` (PKCE) callbacks at this same `auth/callback` URL are usually
 * Google OAuth's — `useGoogleAuth` normally consumes those directly from the
 * `openAuthSessionAsync` result URL. But this handler is also a *safety net*
 * for that flow: Android can deliver the callback here via a `Linking` 'url'
 * event even when `openAuthSessionAsync` resolves with `dismiss`/no URL (its
 * Custom Tab returned via a fresh Intent) or never resolves at all (the app
 * process was killed while the Custom Tab was open — `useGoogleAuth`'s
 * in-memory state is lost, but the OS still redelivers the deep link here on
 * relaunch). Without this fallback those logins would fail silently with no
 * recovery path, which is worse than the alternative below.
 *
 * Both entry points can therefore see the exact same single-use `code`, so
 * `claimOAuthCode` (lib/google-auth.ts) arbitrates: whichever side calls it
 * first gets `true` and performs the exchange; the loser gets `false` and
 * does nothing silently (no error) — the flow already succeeded via the
 * other path. Without this, the same `code` gets exchanged twice and the
 * second exchange always fails, surfacing a bogus auth error to an
 * already-signed-in user (PM-verified Critical). Since the `token_hash`
 * branch above already returns for anything with a `token_hash`, any `code`
 * reaching this point is assumed to be an OAuth callback.
 * Fragment tokens (implicit flow) are no longer accepted (no setSession).
 *
 * Password recovery links use the same callback URL, so we flag them via
 * setPasswordRecoveryPending *before* establishing the session — AuthGate
 * reads that flag to route to /(auth)/reset-password instead of /(app).
 *
 * If session establishment then fails (expired/reused link, thrown error),
 * the flag is cleared again — otherwise a stale "recovery pending" flag would
 * hijack the user's *next*, unrelated normal sign-in and bounce them to
 * reset-password. Only cleared when *this* call set it, so an unrelated
 * confirmation-link failure never wipes out a real pending recovery.
 *
 * `claimedTokenHashes` は処理中・成功済みの token_hash (RootLayout が1つ持つ)。同じリンクが
 * getInitialURL と url イベントから同時に届いても verifyOtp を1回にするため、await より前に同期で
 * 印を付ける。成功したら残し、ログイン中で断ったとき・verifyOtp が失敗したときは外す
 * (ログアウト後や通信が戻ってから開き直せる)。
 *
 * `isColdStart` (same convention as scanner's `_layout.tsx`) is `true` only
 * when this call originated from `Linking.getInitialURL()` (app launched
 * from a killed state). It gates the OAuth safety-net failure Alert below:
 * on cold start the warm `useGoogleAuth` JS context never existed, so
 * nothing has shown the user an error yet; on warm delivery (the
 * `addEventListener("url", …)` path) that context is alive and already
 * showed its own error, so alerting again here would double-notify.
 */
async function completeAuthDeepLink(
  url: string | null,
  claimedTokenHashes: Set<string>,
  isColdStart = false,
): Promise<void> {
  if (url && isMeasureLink(url)) {
    if (isColdStart) receiveColdStartMeasureUrl(url);
    return;
  }
  if (!url || !supabase || !url.includes("auth/callback")) return;
  let flaggedRecoveryInThisCall = false;
  try {
    // Use expo-linking's parser: React Native's URL.searchParams is unreliable
    // (google-auth builds URLSearchParams from the hash by hand for the same
    // reason), so parse queryParams the RN-safe way.
    const queryParams = Linking.parse(url).queryParams;

    const typeParam = queryParams?.type;
    const emailOtpType = isEmailOtpLinkType(typeParam) ? typeParam : null;

    // 新形式: Supabase メールテンプレートの token_hash + type。code / fragment
    // token より先にチェックし、両方揃う場合は token_hash を優先する。
    const tokenHashParam = queryParams?.token_hash;
    const tokenHash = typeof tokenHashParam === "string" ? tokenHashParam : null;

    if (tokenHash && emailOtpType) {
      // ログイン中は、別のアカウントのリンクで切り替わらないよう verifyOtp を呼ばずに断る。
      // 判定は React state ではなく getSession で行う (この処理は AuthProvider の外にあり、
      // コールドスタートでは state より先に走る)。取得に失敗したときはログイン中とみなす。
      if (claimedTokenHashes.has(tokenHash)) return;
      claimedTokenHashes.add(tokenHash);
      if (await hasSession()) {
        claimedTokenHashes.delete(tokenHash);
        Alert.alert(
          i18n.t("auth.deepLinkAlreadyLoggedIn.title"),
          i18n.t("auth.deepLinkAlreadyLoggedIn.message"),
        );
        return;
      }
      if (emailOtpType === "recovery") {
        setPasswordRecoveryPending(true);
        flaggedRecoveryInThisCall = true;
      }
      let failed = false;
      try {
        const { error } = await supabase.auth.verifyOtp({
          type: emailOtpType,
          token_hash: tokenHash,
        });
        failed = !!error;
      } catch {
        failed = true;
      }
      if (failed) {
        claimedTokenHashes.delete(tokenHash);
        if (flaggedRecoveryInThisCall) setPasswordRecoveryPending(false);
        alertDeepLinkFailed();
      }
      return;
    }

    const codeParam = queryParams?.code;
    const code = typeof codeParam === "string" ? codeParam : null;

    // type=recovery クエリでパスワードリセットリンクを判別する
    // (旧 flow=password-recovery マーカーから置き換え。redirectTo はクエリなしで
    // 統一したためマーカーは付与されなくなった)
    const isRecoveryLink = emailOtpType === "recovery";

    // Google OAuth コールバック (`?code=...`)。token_hash 分岐は上で既に
    // リターン済みなので、ここに到達する code は OAuth 由来とみなしてよい。
    // useGoogleAuth (openAuthSessionAsync の戻り URL) と、この Linking
    // グローバルハンドラの両方に同一 code が届きうる (Android で Custom Tabs
    // 復帰が新規 Intent になった場合や、ブラウザ表示中のプロセス kill から
    // 復帰した場合)。claimOAuthCode で「最初に処理を claim した側だけが
    // 交換する」を保証し、後から来た側は既に成功している前提でエラーを
    // 出さず何もしない (claim/交換の間に await を挟まないこと)。
    if (code) {
      const claim = claimOAuthCode(code);
      if (!claim.claimed) {
        // useGoogleAuth 側が既にこの code を claim 済み。ここでは実際の交換結果を
        // 通知する義務は無い (成功時は何もしない設計のまま。失敗時は useGoogleAuth
        // 側が claim.result を見て自前でエラー表示するため、二重通知は避ける)。
        return;
      }
      if (isRecoveryLink) {
        setPasswordRecoveryPending(true);
        flaggedRecoveryInThisCall = true;
      }
      try {
        // exchangeCodeForSession doesn't throw for an expired/reused code — it
        // resolves with `error` set — so we must check it explicitly, not just catch.
        // A null `error` alone isn't sufficient either: the warm path (useGoogleAuth
        // → the shared package's signInWithGoogle) treats `error:null` with no
        // `session` as a failure (`session_not_received`). Without mirroring that
        // check here, the exact same expired/stale code could resolve as a failure
        // via one path and a silent "success" via the other, depending on which
        // side wins claimOAuthCode below — the same claim-race asymmetry this
        // refactor exists to remove (PM-verified).
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error || !data.session) {
          claim.resolve({ success: false });
          if (flaggedRecoveryInThisCall) {
            setPasswordRecoveryPending(false);
          }
          // この分岐は claimOAuthCode に勝った (= 実際にこの code を交換しようとした)
          // 側でのみ到達する。claim に負けた側 (上の `if (!claim.claimed)`)
          // は正常系なのでここには来ない — エラー表示するのは実際に交換を試みて
          // 失敗した場合のみ。
          // 通知するかどうかは isColdStart (getInitialURL 経由 = アプリ起動時に
          // 呼ばれたか) で分岐する:
          //   - cold start: ブラウザ表示中にアプリが kill されていた場合、warm
          //     path (useGoogleAuth) の JS コンテキストごと失われている。無言で
          //     失敗するとユーザーは理由も分からず取り残されるため通知する。
          //   - warm (addEventListener 経由): useGoogleAuth の JS コンテキストが
          //     生きており、warm path 側が既にエラー表示済みのはずなので通知しない
          //     (通知すると二重表示になる。scanner と同じ方式、PM 判断)。
          if (isColdStart) {
            // i18next の `t` は内部で `this` (this.translator) に依存するため、
            // 素の関数参照 (`i18n.t`) をそのまま渡すと `this` が失われて壊れる。
            // `.bind(i18n)` で常に `i18n` を receiver にして呼び出す。
            Alert.alert(
              i18n.t("common.error"),
              error
                ? localizeAuthError(error.message, i18n.t.bind(i18n))
                : i18n.t("auth.errors.sessionNotFound"),
            );
          }
          return;
        }
        claim.resolve({ success: true });
      } catch (exchangeException) {
        claim.resolve({ success: false });
        throw exchangeException;
      }
      return;
    }
    // #access_token / #refresh_token (implicit flow) で setSession する経路は無い。
    // 別アカウントのトークンを URL だけでセッションにできてしまうため削除した。
    // メールのリンクが期限切れなどのときは #error=… が届くので、失敗として知らせる。
    if (/[#&]error=/.test(url)) alertDeepLinkFailed();
  } catch {
    // Invalid/expired link — leave the user on the auth screen to retry.
    if (flaggedRecoveryInThisCall) {
      setPasswordRecoveryPending(false);
    }
  }
}

// Load the same fonts used by the FFmpeg exporter so the preview matches the
// rendered video. NotoSansJP-Bold is the sans-serif default — its glyph set
// covers Japanese as well as Latin, which the timer's memo overlay needs.
// NotoSansMono-Bold is used when the user picks monospace (Latin only).
// Best-effort: failures fall back to the system font.
Font.loadAsync({
  "NotoSansJP-Bold": require("../assets/fonts/NotoSansJP-Bold.ttf"),
  "NotoSansMono-Bold": require("../assets/fonts/NotoSansMono-Bold.ttf"),
}).catch(() => {});

// ChakraPetch_700Bold is the brand wordmark on the login entry screen (same as the web header).
Font.loadAsync({ ChakraPetch_700Bold }).catch(() => {});

function AuthGate() {
  const { user, isAuthenticated, loading, guardianCheckPending } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const redirectDone = useRef(false);
  const prevAuthStateRef = useRef({ user: !!user });
  const passwordRecoveryPending = usePasswordRecoveryPending();

  useEffect(() => {
    // 保護者かどうかの判定が終わるまでは何も決めない (アプリ本体へ送らない)
    if (loading || guardianCheckPending) return;

    // 認証状態が変化したときだけリダイレクトフラグをリセット (下の常時ガードが早めに
    // return しても、認証状態の変化を取りこぼさないよう先に評価する)
    const prevUser = prevAuthStateRef.current.user;
    if (prevUser !== !!user) {
      redirectDone.current = false;
      prevAuthStateRef.current = { user: !!user };
    }

    const inAuthGroup = segments[0] === "(auth)";
    // segments is a typed tuple keyed to the app's route structure, so its
    // length/shape varies per route — widen to a plain array before indexing
    // an arbitrary position to avoid a "no element at index" type error.
    const segmentList: readonly string[] = segments;
    const isOnResetPasswordScreen = inAuthGroup && segmentList[1] === "reset-password";

    // 常時ガード (redirectDone の one-shot ゲートより前に評価する): リカバリー
    // セッションが有効な間は reset-password 以外のどの画面に居ても押し戻す。
    // redirectDone は認証状態が変わるまで再チェックしないため、スワイプバック
    // や他コンポーネントの router.replace で reset-password から離脱されると
    // パスワード未変更のまま素通りできてしまう — この分岐はそれを防ぐため
    // redirectDone に依存させず、segments が変わるたびに毎回評価する。
    if (passwordRecoveryPending && !!user && !isOnResetPasswordScreen) {
      router.replace("/(auth)/reset-password");
      return;
    }

    // 常時ガード: 未ログインのまま (auth) 以外へ移ったら get-started へ押し戻す。
    // 起動後の deep link (measure → /(app)) などで segments が変わるたびに評価する。
    if (!isAuthenticated && !inAuthGroup) {
      router.replace("/(auth)/get-started");
      return;
    }

    if (redirectDone.current) return;

    if (!!user && inAuthGroup) {
      // パスワードリセットリンクで確立したセッションは、通常ログインと違い
      // reset-password 画面へ誘導する (completeAuthDeepLink が事前にフラグを立てる)。
      // 通常はこの分岐に到達する前に上の常時ガードが処理するが、念のため残す。
      redirectDone.current = true;
      if (passwordRecoveryPending) {
        router.replace("/(auth)/reset-password");
      } else {
        router.replace("/(app)");
      }
    }
  }, [user, isAuthenticated, loading, guardianCheckPending, segments, router, passwordRecoveryPending]);

  // アプリ本体 ((app)) を描画しない間はスピナーを出す: 判定中 (guardianCheckPending) と、未ログインで
  // 上の effect が get-started へ送るまでの間 (締め出した直後に (app) が一瞬描画されるのを防ぐ)。
  // Slot を外すのは (app) に居るときだけにする。リンクで開いた存在しない経路 (auth/callback) など
  // (app) 以外で Slot を外すと、ナビゲータが付いていない間の router.replace が効かず、
  // segments が変わらないので effect も再実行されず、画面が取り残される。
  const hideApp = segments[0] === "(app)" && (guardianCheckPending || !isAuthenticated);

  if (loading || hideApp) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return <Slot />;
}

/**
 * 起動中に SwimHub から計測の依頼が届いたときの受け口 (lib/handoff/measure-link.ts)。
 * 編集中 (editor・capture・export のどれかが開いている) なら、編集中の動画を閉じてよいかを
 * 確かめ、OK ならホームまで戻して編集の状態を消してから依頼を保存する。編集画面が2つ
 * 重ならないように、依頼の URL では expo-router に遷移させない (app/+native-intent.tsx)。
 */
const EDITOR_RESET_DELAY_MS = 600;

function MeasureLinkHandler() {
  const router = useRouter();
  const navigationRef = useNavigationContainerRef();
  const { isAuthenticated } = useAuth();
  const isAuthenticatedRef = useRef(isAuthenticated);
  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => {
    const handle = createWarmMeasureLinkHandler({
      getRootState: () => (navigationRef.isReady() ? navigationRef.getRootState() : undefined),
      isAuthenticated: () => isAuthenticatedRef.current,
      confirmReplace: (onConfirm, onCancel) => {
        Alert.alert(
          i18n.t("handoff.replaceEditingTitle"),
          i18n.t("handoff.replaceEditingMessage"),
          [
            { text: i18n.t("common.cancel"), style: "cancel", onPress: onCancel },
            {
              text: i18n.t("handoff.replaceEditingConfirm"),
              style: "destructive",
              onPress: onConfirm,
            },
          ],
          // Android でダイアログの外や戻るボタンで閉じたときもキャンセル扱いにする
          { cancelable: true, onDismiss: onCancel },
        );
      },
      // 一番下 (ホーム) まで戻す。崩れたスタック (途中にホームが挟まる) でも全部閉じる
      dismissToHome: () => {
        if (router.canDismiss()) router.dismissAll();
      },
      // 閉じるアニメーションの間はまだ編集画面が描画されているので、終わってから消す。
      // その間に新しい編集が始まっていたら消さない (新しい編集は自分で reset している)。
      resetEditor: () => {
        setTimeout(() => {
          const state = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
          if (!hasEditingRoute(state)) useEditorStore.getState().reset();
        }, EDITOR_RESET_DELAY_MS);
      },
      saveRequest: saveMeasureRequest,
    });
    const sub = Linking.addEventListener("url", (e) => {
      if (isMeasureLink(e.url)) handle(e.url);
    });
    return () => sub.remove();
  }, [router, navigationRef]);

  return null;
}

/**
 * 広告 SDK の準備（同意取得 → 初期化）を起動時に済ませておく。
 * Google の推奨どおり同意情報は起動ごとに更新し、同意フォームが必要なら表示する。
 * プランが確定するまで（ログイン画面・サブスク取得中）は待ち、Premium なら何もしない
 * — 広告を出さないユーザーに同意フォームや SDK の通信を発生させないため。
 */
function AdsBootstrap() {
  const { subscription, subscriptionResolved } = useAuth();
  const isPremium = checkIsPremium(subscription);
  useEffect(() => {
    if (!subscriptionResolved || isPremium) return;
    void ensureAdsReady();
  }, [subscriptionResolved, isPremium]);
  return null;
}

export default function RootLayout() {
  // The app is portrait-only except the camera capture screen, which locks
  // itself to landscape and restores this lock when it closes. The native
  // config allows all orientations (needed for that screen), so lock here.
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  // Complete auth deep links (email confirmation / password reset): the cold-
  // start URL (isColdStart=true, see completeAuthDeepLink's doc comment)
  // plus any received while the app is open (isColdStart defaults to false).
  const claimedTokenHashesRef = useRef(new Set<string>());
  useEffect(() => {
    const claimed = claimedTokenHashesRef.current;
    Linking.getInitialURL()
      .then((url) => completeAuthDeepLink(url, claimed, true))
      .catch(() => {
        // 初期 URL の取得に失敗した場合は認証画面のまま再試行させる
      });
    const sub = Linking.addEventListener("url", (e) => completeAuthDeepLink(e.url, claimed));
    return () => sub.remove();
  }, []);

  return (
    <I18nProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <AdsBootstrap />
        <MeasureLinkHandler />
        <AuthGate />
      </AuthProvider>
    </I18nProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.background,
  },
});

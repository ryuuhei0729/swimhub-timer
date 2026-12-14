import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import { supabase, clearMmkvCaches } from "../lib/supabase";
import type { SubscriptionInfo } from "@swimhub-timer/shared";
import type { TimerMobileAuthContextType } from "@swimhub-timer/shared/types/auth";
import { useAuthState } from "@swimhub-timer/shared/hooks";
import {
  initRevenueCat,
  loginRevenueCat,
  logoutRevenueCat,
  addCustomerInfoUpdateListener,
} from "../lib/revenucat";
import { setPasswordRecoveryPending } from "../lib/passwordRecovery";
import { clearMeasureRequest } from "../stores/measure-request-store";
import i18n from "../lib/i18n";

export type AuthContextType = TimerMobileAuthContextType & {
  /**
   * ログイン中のユーザーが保護者アカウントかどうかの判定が終わっていない (または締め出し中)。
   * true の間は AuthGate がアプリ本体の画面を描画しない。
   */
  guardianCheckPending: boolean;
};

// 保護者かどうかの判定結果をユーザー ID ごとに持つ。通信できないときの判定に使う。
// サインアウト時に clearMmkvCaches が空にする認証ストア (supabase-auth-enc・supabase-auth) とは
// 別のストアに置く。同じ所に置くと、締め出しの signOut で消えて次の圏外起動で素通りになる。
const GUARDIAN_STORE_ID = "swimhub-timer-guardian-check";

function guardianStore() {
  try {
    const { createMMKV } = require("react-native-mmkv");
    return createMMKV({ id: GUARDIAN_STORE_ID });
  } catch {
    // Expo Go: 保存なし
    return null;
  }
}

function loadCachedIsGuardian(userId: string): boolean | null {
  const value = guardianStore()?.getString(userId);
  return value === "1" ? true : value === "0" ? false : null;
}

function saveCachedIsGuardian(userId: string, isGuardian: boolean): void {
  guardianStore()?.set(userId, isGuardian ? "1" : "0");
}

/**
 * confirmed: 保護者でないと確定 (RevenueCat にログインしてよい)
 * provisional: 通信できず判定できないまま仮に通している (AppState が active に戻ったら再判定する)
 */
type GuardianStatus = { userId: string; status: "confirmed" | "provisional" };

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, session, loading } = useAuthState(supabase);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  // プランが確定したユーザーの ID。user オブジェクトはトークン更新のたびに作り直される
  // ことがあるため、真偽値ではなく ID で持ち、別ユーザーに切り替わったら自動で未確定に戻す。
  const [resolvedForUserId, setResolvedForUserId] = useState<string | null>(null);
  const currentUserIdRef = useRef<string | null>(null);
  currentUserIdRef.current = user?.id ?? null;
  const [guardianStatus, setGuardianStatus] = useState<GuardianStatus | null>(null);
  const lockedOutUserIdRef = useRef<string | null>(null);
  const guardianStatusRef = useRef<GuardianStatus | null>(null);
  guardianStatusRef.current = guardianStatus;

  // RevenueCat SDK 初期化（1回のみ）
  useEffect(() => {
    initRevenueCat();
  }, []);

  // Supabase の user_subscriptions テーブルからサブスクリプション情報を直接取得する
  // API 経由だと Bearer token の有効期限切れで 401 になる問題があったため、
  // Supabase クライアントを直接使う（token refresh が内蔵されている）
  //
  // 戻り値: 取得できた → SubscriptionInfo / 行が無い（= 無料扱い）→ "missing" /
  // 取得失敗（オフライン等）→ null。"missing" と null を区別しないと、通信失敗中の
  // 課金ユーザーを「無料」と確定させてしまう。
  const fetchSubscription = React.useCallback(
    async (userId: string): Promise<SubscriptionInfo | "missing" | null> => {
      if (!supabase) return null;
      try {
        const { data, error } = (await supabase
          .from("user_subscriptions")
          .select("plan, status, cancel_at_period_end, premium_expires_at, trial_end")
          .eq("id", userId)
          .maybeSingle()) as {
          data: {
            plan: string;
            status: string | null;
            cancel_at_period_end: boolean | null;
            premium_expires_at: string | null;
            trial_end: string | null;
          } | null;
          error: unknown;
        };
        if (error) return null;
        if (!data) return "missing";
        return {
          plan: data.plan as "free" | "premium",
          status: (data.status as SubscriptionInfo["status"]) ?? null,
          cancelAtPeriodEnd: data.cancel_at_period_end ?? false,
          premiumExpiresAt: data.premium_expires_at ?? null,
          trialEnd: data.trial_end ?? null,
        };
      } catch {
        return null;
      }
    },
    [],
  );

  // 取得結果を state に反映する。取得中にユーザーが切り替わっていたら古い結果は捨てる。
  // 取得失敗（null）では subscription も確定状態も変えない（直前の値を保つ）。
  const loadSubscription = React.useCallback(
    async (userId: string) => {
      const result = await fetchSubscription(userId);
      if (result === null || currentUserIdRef.current !== userId) return;
      setSubscription(result === "missing" ? null : result);
      setResolvedForUserId(userId);
    },
    [fetchSubscription],
  );

  // サブスクリプション情報を再取得する公開メソッド
  const refreshSubscription = React.useCallback(async () => {
    if (user?.id) {
      await loadSubscription(user.id);
    }
  }, [user?.id, loadSubscription]);

  const signOut = React.useCallback(async () => {
    if (!supabase) {
      return {
        error: new Error("Supabaseクライアントが初期化されていません"),
      };
    }
    try {
      await logoutRevenueCat();

      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) {
        await supabase.auth.signOut({ scope: "local" });
      }
    } catch {
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch (localError) {
        console.error("Sign out error:", localError);
        return { error: localError as Error };
      }
    } finally {
      setSubscription(null);
      // サインアウト後に stale なリカバリー保留フラグが残ると、次に別アカウント
      // で通常ログインした際 AuthGate が誤って reset-password へ誘導してしまう。
      setPasswordRecoveryPending(false);
      clearMmkvCaches();
      // SwimHub からの計測要求は、サインアウトした利用者のものではなくなる
      clearMeasureRequest();

      try {
        const { useEditorStore } = await import("../stores/editor-store");
        useEditorStore.getState().reset();
      } catch {
        // ストアがまだ読み込まれていない場合は無視
      }
    }
    return { error: null };
  }, []);

  // 保護者アカウントはこのアプリでは使えない: アプリ自身の signOut (端末の後片付けをする) で
  // サインアウトし、理由を出す。ログイン入口へは AuthGate が user=null を見て戻す。
  const lockOutGuardian = React.useCallback(
    async (userId: string) => {
      if (lockedOutUserIdRef.current === userId) return;
      lockedOutUserIdRef.current = userId;
      await signOut();
      Alert.alert(
        i18n.t("auth.guardianNotAllowed.title"),
        i18n.t("auth.guardianNotAllowed.description"),
      );
    },
    [signOut],
  );

  // 保護者かどうかを決める。このユーザーの保存値があれば RPC を待たずにそれで進め
  // (保護者なら締め出し、そうでなければアプリ本体へ)、RPC は裏で問い合わせ直す。
  // 保存値が無いときだけ RPC を待つ。RPC (is_guardian_account) の戻り値 null・false は
  // 保護者でない。通信できず保存値も無ければ仮に通し、AppState が active に戻ったら再判定する。
  const checkGuardian = React.useCallback(
    async (userId: string) => {
      const isCurrent = () => currentUserIdRef.current === userId;
      const cached = loadCachedIsGuardian(userId);
      if (cached === true) {
        // 待たずに締め出すが、保護者の役割が外れていたら次のログインで入れるよう、保存値は更新する。
        // 問い合わせは本人のセッションが要るので、サインアウトより先に送る。
        const recheck = supabase
          ? Promise.resolve(supabase.rpc("is_guardian_account")).then(
              (result) => {
                if (!result.error) saveCachedIsGuardian(userId, result.data === true);
              },
              () => {},
            )
          : Promise.resolve();
        await lockOutGuardian(userId);
        await recheck;
        return;
      }
      if (cached === false) {
        setGuardianStatus({ userId, status: "confirmed" });
      }
      let isGuardian: boolean | null = null;
      try {
        const result = supabase ? await supabase.rpc("is_guardian_account") : null;
        if (result && !result.error) {
          isGuardian = result.data === true;
          saveCachedIsGuardian(userId, isGuardian);
        }
      } catch {
        // 通信できない: 保存値のまま (無ければ仮に通す)
      }
      if (!isCurrent()) return;
      if (isGuardian === true) {
        await lockOutGuardian(userId);
      } else if (cached === null) {
        setGuardianStatus({ userId, status: isGuardian === false ? "confirmed" : "provisional" });
      }
    },
    [lockOutGuardian],
  );

  // user が変わったら保護者かどうかを判定し、サブスクリプションを取得する
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId) {
      void checkGuardian(userId);
    } else {
      lockedOutUserIdRef.current = null;
      setGuardianStatus(null);
    }
  }, [userId, checkGuardian]);

  // 通信が戻ったとき (アプリがフォアグラウンドに戻ったとき) に、仮に通しているユーザーを判定し直す
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      const current = currentUserIdRef.current;
      if (
        state === "active" &&
        current &&
        guardianStatusRef.current?.userId === current &&
        guardianStatusRef.current.status === "provisional"
      ) {
        void checkGuardian(current);
      }
    });
    return () => sub.remove();
  }, [checkGuardian]);

  // RevenueCat には、保護者でないと確定してからログインする
  const confirmedUserId = guardianStatus?.status === "confirmed" ? guardianStatus.userId : null;
  useEffect(() => {
    if (confirmedUserId) loginRevenueCat(confirmedUserId);
  }, [confirmedUserId]);

  useEffect(() => {
    if (user) {
      void loadSubscription(user.id);
    } else {
      setSubscription(null);
    }
  }, [user, loadSubscription]);

  // RevenueCat の顧客情報更新リスナー
  useEffect(() => {
    const unsubscribe = addCustomerInfoUpdateListener(() => {
      // RevenueCat 側で購入/更新が発生したら Supabase から再取得
      if (user?.id) {
        void loadSubscription(user.id);
      }
    });
    return unsubscribe;
  }, [user, loadSubscription]);

  const subscriptionResolved = !!user && resolvedForUserId === user.id;

  const value: AuthContextType = {
    user,
    session,
    loading,
    isAuthenticated: !!user,
    subscription,
    subscriptionResolved,
    signOut,
    refreshSubscription,
    guardianCheckPending: !!user && guardianStatus?.userId !== user.id,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

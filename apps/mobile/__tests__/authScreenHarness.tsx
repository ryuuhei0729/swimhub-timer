/**
 * 未ログインの画面 ((auth) グループ: get-started・email・forgot-password) の共通ハーネス。
 * テストファイルでは画面より前に `import { ... } from "./authScreenHarness";` する。
 * jest.config.js の testPathIgnorePatterns (Harness.tsx) でテストとしては集めない。
 *
 * モックするモジュール (テストファイル側で同じモジュールを jest.mock し直さない。挙動を変えたいときは
 * ここに設定項目を足す):
 *  - react-i18next   … t はキーをそのまま返す。オプション付きなら `キー {"minLength":6}` の形。
 *                       auth.termsAgree だけは「auth.terms」「privacy.title」を含む文を返す
 *                       (本物の同意文と同じく、規約とプライバシーポリシーの語を文中に持たせて、リンクを確かめるため)
 *  - expo-router     … useRouter は authHarness.router。canGoBack の既定は false (起動直後に AuthGate が replace で
 *                       入口を出したとき)。setCanGoBack(true) で「他の画面から push で来た」を再現する
 *  - ../hooks/useGoogleAuth / ../hooks/useAppleAuth … setOAuthState() で loading・error・isAvailable を変える。
 *                       サインインは authHarness.signInWithGoogle / signInWithApple のスパイ
 *  - ../contexts/AuthProvider … 未ログイン
 *  - ../lib/supabase … auth.signInWithPassword / signUp / resetPasswordForEmail / updateUser のスパイ
 *                       (メール画面は本物の useEmailAuth を通す。結果は authHarness.supabaseAuth.*.mockResolvedValue で変える)
 *  - ../lib/google-auth … getRedirectUri は "swimhubtimer://auth/callback"
 *  - react-native の Linking.openURL は resetAuthHarness() でスパイする
 *
 * 「直近で利用」の記録 (lib/lastLoginMethod) と計測依頼のストアは本物 (MMKV は jest.setup のモック)。
 * resetAuthHarness() が両方を空にする。
 */
import { Linking } from "react-native";
import { createMMKV } from "react-native-mmkv";

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------
export const TERMS_AGREE_TEXT = "同意: auth.terms と privacy.title";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (key === "auth.termsAgree") return "同意: auth.terms と privacy.title";
      return opts && Object.keys(opts).length > 0 ? `${key} ${JSON.stringify(opts)}` : key;
    },
  }),
}));

// ---------------------------------------------------------------------------
// router
// ---------------------------------------------------------------------------
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  dismissTo: jest.fn(),
  canGoBack: jest.fn(() => false),
};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
}));

// ---------------------------------------------------------------------------
// OAuth フック
// ---------------------------------------------------------------------------
type OAuthState = {
  googleLoading: boolean;
  googleError: string | null;
  appleLoading: boolean;
  appleError: string | null;
  appleAvailable: boolean;
};
const DEFAULT_OAUTH: OAuthState = {
  googleLoading: false,
  googleError: null,
  appleLoading: false,
  appleError: null,
  appleAvailable: true,
};
const mockOAuth: { state: OAuthState } = { state: { ...DEFAULT_OAUTH } };
const mockSignInWithGoogle = jest.fn(async () => ({ success: true }));
const mockSignInWithApple = jest.fn(async () => ({ success: true }));

jest.mock("../hooks/useGoogleAuth", () => ({
  useGoogleAuth: () => ({
    signInWithGoogle: mockSignInWithGoogle,
    loading: mockOAuth.state.googleLoading,
    error: mockOAuth.state.googleError,
    clearError: jest.fn(),
  }),
}));
jest.mock("../hooks/useAppleAuth", () => ({
  useAppleAuth: () => ({
    signInWithApple: mockSignInWithApple,
    loading: mockOAuth.state.appleLoading,
    error: mockOAuth.state.appleError,
    clearError: jest.fn(),
    isAvailable: mockOAuth.state.appleAvailable,
  }),
}));

// ---------------------------------------------------------------------------
// 認証 (未ログイン) と supabase
// ---------------------------------------------------------------------------
jest.mock("../contexts/AuthProvider", () => ({
  useAuth: () => ({
    user: null,
    session: null,
    loading: false,
    isAuthenticated: false,
    subscription: null,
    subscriptionResolved: false,
    signOut: jest.fn(async () => ({ error: null })),
    refreshSubscription: jest.fn(async () => {}),
  }),
}));

const mockSupabaseAuth = {
  signInWithPassword: jest.fn(),
  signUp: jest.fn(),
  resetPasswordForEmail: jest.fn(),
  updateUser: jest.fn(),
};
jest.mock("../lib/supabase", () => ({
  supabase: { auth: mockSupabaseAuth },
}));
jest.mock("../lib/google-auth", () => ({
  getRedirectUri: () => "swimhubtimer://auth/callback",
}));

// ---------------------------------------------------------------------------
// 公開する操作
// ---------------------------------------------------------------------------
export const authHarness = {
  router: mockRouter,
  signInWithGoogle: mockSignInWithGoogle,
  signInWithApple: mockSignInWithApple,
  supabaseAuth: mockSupabaseAuth,
  openURL: undefined as unknown as jest.SpyInstance,
};

export function setOAuthState(next: Partial<OAuthState>): void {
  mockOAuth.state = { ...mockOAuth.state, ...next };
}

export function setCanGoBack(value: boolean): void {
  mockRouter.canGoBack.mockReturnValue(value);
}

/** 新規登録の成功 (確認メールを送った) ときの signUp の応答。identities が1件ある */
export const SIGN_UP_SENT = {
  data: { user: { id: "new-user", identities: [{ id: "identity-1" }] }, session: null },
  error: null,
};
/** 登録済みのメールで新規登録したときの signUp の応答 (Confirm Email 有効時)。identities が空 */
export const SIGN_UP_ALREADY_REGISTERED = {
  data: { user: { id: "existing-user", identities: [] }, session: null },
  error: null,
};

/** 各テストの前に呼ぶ。モックの返り値・OAuth の状態・直近で利用の記録・計測依頼を初期化する */
export function resetAuthHarness(): void {
  jest.clearAllMocks();
  mockOAuth.state = { ...DEFAULT_OAUTH };
  mockRouter.canGoBack.mockReturnValue(false);
  mockSupabaseAuth.signInWithPassword.mockReset().mockResolvedValue({ data: {}, error: null });
  mockSupabaseAuth.signUp.mockReset().mockResolvedValue(SIGN_UP_SENT);
  mockSupabaseAuth.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
  mockSupabaseAuth.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  // 「直近で利用」(lib/lastLoginMethod) と計測依頼は同じ MMKV ストアにある
  createMMKV({ id: "swimhub-timer-settings" }).clearAll();
  authHarness.openURL?.mockRestore?.();
  authHarness.openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
}

/** router のどれか (push / replace / navigate / dismissTo) で渡された行き先をすべて返す */
export function navigatedTo(): string[] {
  return [
    ...mockRouter.push.mock.calls,
    ...mockRouter.replace.mock.calls,
    ...mockRouter.navigate.mock.calls,
    ...mockRouter.dismissTo.mock.calls,
  ].map((c) => {
    const target = c[0] as string | { pathname: string };
    return typeof target === "string" ? target : target.pathname;
  });
}

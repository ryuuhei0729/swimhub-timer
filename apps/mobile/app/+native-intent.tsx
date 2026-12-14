/**
 * 認証メールのリンク (swimhubtimer://auth/callback?…) は、アプリ内にその名前のルートが無い。
 * そのままだと Expo Router が「Unmatched Route」を出して画面が止まり、リンクの処理 (app/_layout.tsx の
 * completeAuthDeepLink。Linking で URL を直接受ける) が済んでも AuthGate の遷移が効かない。
 * ルートとしては "/" に読み替える ("/" は未ログインなら AuthGate が get-started へ、ログイン中は
 * そのままホームに送る)。リンクの中身は Linking 側が元の URL で受けるので、読み替えの影響は受けない。
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return path.includes("auth/callback") ? "/" : path;
}

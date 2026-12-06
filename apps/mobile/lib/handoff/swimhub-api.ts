import { supabase } from "../supabase";
import { ApiError } from "../api-client";
import { SWIMHUB_API_URL } from "./config";

export interface TimerHandoffUploadUrls {
  videoUploadUrl: string;
  thumbnailUploadUrl: string;
  videoPath: string;
  thumbnailPath: string;
}

/** SwimHub 本体の upload-url (`type: "timer-handoff"`)。Premium でなければ 403 PREMIUM_REQUIRED。 */
export async function getTimerHandoffUploadUrls(id: string): Promise<TimerHandoffUploadUrls> {
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  if (!session?.access_token) throw new ApiError("認証が必要です", "UNAUTHORIZED", 401);

  const response = await fetch(`${SWIMHUB_API_URL}/api/storage/videos/upload-url`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ type: "timer-handoff", id, contentType: "video/mp4" }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    // 本体は 403 を `{ error: "PREMIUM_REQUIRED" }` で返す
    throw new ApiError(
      body.error ?? "サーバーエラーが発生しました",
      body.error === "PREMIUM_REQUIRED" ? "PREMIUM_REQUIRED" : "API_ERROR",
      response.status,
    );
  }
  return (await response.json()) as TimerHandoffUploadUrls;
}

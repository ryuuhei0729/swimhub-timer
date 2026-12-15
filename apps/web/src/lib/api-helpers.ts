import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerComponentClient } from "@/lib/supabase/server";

export interface VerifyAuthResult {
  uid: string;
  email: string | undefined;
  supabase: SupabaseClient;
}

type VerifyAuthSuccess = { result: VerifyAuthResult };
type VerifyAuthFailure = { error: NextResponse };

/**
 * 保護者アカウントを止める。ユーザー権限のクライアントで RPC is_guardian_account を呼ぶ
 * (service_role には auth.uid() が無く、常に false になるため admin では判定できない)。
 * 戻り値の null・false は「保護者でない」。判定に失敗したら、保護者でないと決めつけず 503 にする。
 */
async function rejectGuardian(supabase: SupabaseClient): Promise<NextResponse | null> {
  let isGuardian: boolean | null;
  try {
    const { data, error } = await supabase.rpc("is_guardian_account");
    if (error) {
      console.error("is_guardian_account の判定エラー:", error);
      return NextResponse.json({ code: "GUARDIAN_CHECK_FAILED" }, { status: 503 });
    }
    isGuardian = data as boolean | null;
  } catch (err) {
    console.error("is_guardian_account の判定で例外:", err);
    return NextResponse.json({ code: "GUARDIAN_CHECK_FAILED" }, { status: 503 });
  }
  if (isGuardian === true) {
    return NextResponse.json({ code: "GUARDIAN_NOT_ALLOWED" }, { status: 403 });
  }
  return null;
}

async function verifyBearerToken(
  accessToken: string,
): Promise<VerifyAuthSuccess | VerifyAuthFailure> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      error: NextResponse.json(
        { error: "サーバー設定エラー" },
        { status: 500 },
      ),
    };
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      error: NextResponse.json(
        { error: "認証が必要です" },
        { status: 401 },
      ),
    };
  }

  const guardianError = await rejectGuardian(supabase);
  if (guardianError) return { error: guardianError };

  return {
    result: { uid: user.id, email: user.email, supabase },
  };
}

/**
 * Verify the Supabase session.
 * Supports both cookie-based auth (web) and Bearer token auth (mobile).
 */
export async function verifyAuth(
  request: NextRequest,
): Promise<VerifyAuthSuccess | VerifyAuthFailure> {
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const accessToken = authHeader.substring(7);
    return verifyBearerToken(accessToken);
  }

  const supabase = await createServerComponentClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      error: NextResponse.json(
        { error: "認証が必要です" },
        { status: 401 },
      ),
    };
  }

  const guardianError = await rejectGuardian(supabase);
  if (guardianError) return { error: guardianError };

  return {
    result: { uid: user.id, email: user.email, supabase },
  };
}

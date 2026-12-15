/**
 * Sprint Contract (2026-12-11 セキュリティ修正) F7-1 — verifyAuth で保護者アカウントを止める (timer)。
 *
 * PM の裁定「F7 の API 判定」:
 *   verifyAuth (Bearer・cookie の両方) の成功後に、ユーザー権限のクライアントで RPC is_guardian_account を呼ぶ。
 *   保護者は 403 { code: "GUARDIAN_NOT_ALLOWED" }、判定エラーは 503。保護者でないユーザーは不変。
 * v2 の追加裁定: 判定失敗の 503 は { code: "GUARDIAN_CHECK_FAILED" }。RPC の戻り値が null・false は「保護者でない」。
 *
 * 本物の verifyAuth を通し、Supabase のクライアントだけを偽物にする (apiRouteFakes)。
 * 偽物の admin クライアントは is_guardian_account に常に false を返す (service_role には auth.uid() が無い) ので、
 * admin で判定する実装はこのテストで赤になる。
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiWorld, UID, type ApiWorld, type GuardianAnswer } from "@/__tests__/fixtures/apiRouteFakes";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createServerComponentClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(),
}));

import { createClient } from "@supabase/supabase-js";
import { createAdminClient, createServerComponentClient } from "@/lib/supabase/server";
import { verifyAuth } from "@/lib/api-helpers";

let api: ApiWorld;

function setup(init: { guardian?: GuardianAnswer; uid?: string | null } = {}) {
  api = createApiWorld(init);
  vi.mocked(createClient).mockReturnValue(api.sessionClient as unknown as ReturnType<typeof createClient>);
  vi.mocked(createServerComponentClient).mockResolvedValue(
    api.sessionClient as unknown as Awaited<ReturnType<typeof createServerComponentClient>>,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    api.adminClient as unknown as ReturnType<typeof createAdminClient>,
  );
}

const PATHS = {
  bearer: () =>
    new NextRequest("http://localhost/api/user/delete", {
      method: "DELETE",
      headers: { Authorization: "Bearer access-token-of-user" },
    }),
  cookie: () => new NextRequest("http://localhost/api/user/delete", { method: "DELETE" }),
} as const;

beforeEach(() => {
  setup();
});

describe.each(Object.entries(PATHS))("F7-1 verifyAuth (%s)", (path, makeRequest) => {
  it("保護者は 403 で code が GUARDIAN_NOT_ALLOWED", async () => {
    setup({ guardian: true });
    const result = await verifyAuth(makeRequest());

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(403);
    const body = (await result.error.json()) as { code?: string };
    expect(body.code).toBe("GUARDIAN_NOT_ALLOWED");
  });

  it.each([false, null])("判定が %s なら保護者でないので、従来どおり uid を返す", async (answer) => {
    setup({ guardian: answer });
    const result = await verifyAuth(makeRequest());

    expect("result" in result).toBe(true);
    if (!("result" in result)) return;
    expect(result.result.uid).toBe(UID);
  });

  it("判定はユーザー権限のクライアントで RPC is_guardian_account を呼んで行う (admin では呼ばない)", async () => {
    setup({ guardian: false });
    await verifyAuth(makeRequest());

    expect(api.world.rpcCalls.filter((c) => c.name === "is_guardian_account")).toEqual([
      { client: "session", name: "is_guardian_account", args: undefined },
    ]);
  });

  it("判定が PostgREST のエラーを返したら 503 (保護者でないと決めつけて通さない)", async () => {
    setup({ guardian: "error" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await verifyAuth(makeRequest());

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(503);
    expect(((await result.error.json()) as { code?: string }).code).toBe("GUARDIAN_CHECK_FAILED");
    consoleError.mockRestore();
  });

  it("判定が例外を投げても 503", async () => {
    setup({ guardian: "throw" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await verifyAuth(makeRequest());

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(503);
    expect(((await result.error.json()) as { code?: string }).code).toBe("GUARDIAN_CHECK_FAILED");
    consoleError.mockRestore();
  });

  it("未ログイン (getUser 失敗) は従来どおり 401 で、判定の RPC は呼ばない", async () => {
    setup({ uid: null, guardian: true });
    const result = await verifyAuth(makeRequest());

    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error.status).toBe(401);
    expect(api.world.rpcCalls).toEqual([]);
  });

  if (path === "bearer") {
    it("Bearer の判定は、そのトークンを Authorization に載せたクライアントで行う", async () => {
      setup({ guardian: false });
      await verifyAuth(makeRequest());

      expect(createClient).toHaveBeenCalledTimes(1);
      const options = vi.mocked(createClient).mock.calls[0]![2] as {
        global?: { headers?: Record<string, string> };
      };
      expect(options.global?.headers?.Authorization).toBe("Bearer access-token-of-user");
      expect(createServerComponentClient).not.toHaveBeenCalled();
    });
  }
});

/**
 * Sprint Contract (2026-12-11 セキュリティ修正) — timer の API ルート全体。
 *   F7-1: verifyAuth を通る全ルート (user/delete・stripe/*・subscription/status) で、保護者は 403 GUARDIAN_NOT_ALLOWED、
 *         判定エラーは 503 { code: "GUARDIAN_CHECK_FAILED" } (v2)。そのとき削除・Stripe・DB 書き込みのどれも起きない。
 *         保護者でないユーザーは不変
 *   F2-4: stripe/verify-session のルートとそのテストが無い (D6)
 *
 * ルートのハンドラも verifyAuth も本物を通し、Supabase・Stripe だけを偽物にする (apiRouteFakes)。
 * checkout・portal は今は verifyAuth を使っていないが、Bearer でも cookie でも同じ保護者のセッションに見えるように
 * 偽物を揃えてあるので、どちらの経路で認証しても判定される必要がある。
 *
 * 新しいルートを足したらここの ROUTES に足す (下の「ルートの一覧」が、足し忘れを赤で知らせる)。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApiWorld,
  createStripeFake,
  stripeCallCount,
  type ApiWorld,
  type GuardianAnswer,
  type StripeFake,
} from "@/__tests__/fixtures/apiRouteFakes";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createServerComponentClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
}));

import { createClient } from "@supabase/supabase-js";
import { createAdminClient, createServerComponentClient } from "@/lib/supabase/server";
import { getStripe } from "@/lib/stripe";
import { DELETE as deleteUser } from "@/app/api/user/delete/route";
import { GET as subscriptionStatus } from "@/app/api/subscription/status/route";
import { POST as checkout } from "@/app/api/stripe/checkout/route";
import { POST as portal } from "@/app/api/stripe/portal/route";

const API_DIR = path.resolve(import.meta.dirname, "../app/api");

let api: ApiWorld;
let stripe: StripeFake;

function setup(guardian: GuardianAnswer) {
  api = createApiWorld({
    guardian,
    subscriptionRow: { plan: "free", status: null, trial_start: null, stripe_customer_id: "cus_saved" },
  });
  stripe = createStripeFake({ searchIds: ["cus_saved"], activeSubscriptionIds: ["sub_1"] });
  vi.mocked(createClient).mockReturnValue(api.sessionClient as unknown as ReturnType<typeof createClient>);
  vi.mocked(createServerComponentClient).mockResolvedValue(
    api.sessionClient as unknown as Awaited<ReturnType<typeof createServerComponentClient>>,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    api.adminClient as unknown as ReturnType<typeof createAdminClient>,
  );
  vi.mocked(getStripe).mockReturnValue(stripe as unknown as ReturnType<typeof getStripe>);
}

function request(route: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/${route}`, {
    method,
    headers: {
      Authorization: "Bearer access-token-of-user",
      "Content-Type": "application/json",
      referer: "http://localhost/ja/settings",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const ROUTES = [
  { name: "user/delete", call: () => deleteUser(request("user/delete", "DELETE")) },
  { name: "subscription/status", call: () => subscriptionStatus(request("subscription/status", "GET")) },
  {
    name: "stripe/checkout",
    call: () => checkout(request("stripe/checkout", "POST", { priceId: "price_test_monthly" })),
  },
  { name: "stripe/portal", call: () => portal(request("stripe/portal", "POST")) },
] as const;

beforeEach(() => {
  process.env.NEXT_PUBLIC_STRIPE_MONTHLY_PRICE_ID = "price_test_monthly";
  process.env.NEXT_PUBLIC_STRIPE_YEARLY_PRICE_ID = "price_test_yearly";
  setup(false);
});

function expectNoSideEffects() {
  expect(stripeCallCount(stripe)).toBe(0);
  expect(api.adminClient.auth.admin.deleteUser).not.toHaveBeenCalled();
  expect(api.adminClient.functions.invoke).not.toHaveBeenCalled();
  expect(api.world.writes).toEqual([]);
}

describe.each(ROUTES)("F7-1 $name", ({ call }) => {
  it("保護者は 403 で code が GUARDIAN_NOT_ALLOWED。削除・Stripe・DB 書き込みは起きない", async () => {
    setup(true);
    const res = await call();

    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe("GUARDIAN_NOT_ALLOWED");
    expectNoSideEffects();
  });

  it("判定エラーは 503 (code: GUARDIAN_CHECK_FAILED)。削除・Stripe・DB 書き込みは起きない", async () => {
    setup("error");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();

    expect(res.status).toBe(503);
    expect(((await res.json()) as { code?: string }).code).toBe("GUARDIAN_CHECK_FAILED");
    expectNoSideEffects();
    consoleError.mockRestore();
  });

  it("保護者でないユーザーは 403・503 にならない (判定は1回だけ、本人のクライアントで呼ぶ)", async () => {
    setup(false);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();

    expect([403, 503]).not.toContain(res.status);
    expect(api.world.rpcCalls.filter((c) => c.name === "is_guardian_account")).toEqual([
      { client: "session", name: "is_guardian_account", args: undefined },
    ]);
    consoleError.mockRestore();
  });
});

describe("F7-1 保護者でないユーザーの結果は不変 (代表)", () => {
  it("subscription/status は 200 でプランを返す", async () => {
    const res = await subscriptionStatus(request("subscription/status", "GET"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { plan?: string }).plan).toBe("free");
  });

  it("stripe/portal は保存済みの顧客でポータルの URL を返す", async () => {
    const res = await portal(request("stripe/portal", "POST"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url?: string }).url).toBe("https://billing.stripe.com/p/session/test");
  });
});

/** src/app/api の下の route.ts を、api からの相対パス (例 "stripe/checkout") で列挙する */
function listRoutes(dir: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...listRoutes(full, prefix ? `${prefix}/${entry}` : entry));
    } else if (entry === "route.ts") {
      found.push(prefix);
    }
  }
  return found.sort();
}

describe("ルートの一覧 (保護者の判定を通すルートの足し忘れを検出する)", () => {
  it("api の下のルートは auth/callback と、このファイルで判定を確かめている4本だけ", () => {
    expect(listRoutes(API_DIR)).toEqual(
      ["auth/callback", ...ROUTES.map((r) => r.name)].sort(),
    );
  });
});

describe("F2-4 verify-session の削除 (D6)", () => {
  it("stripe/verify-session のディレクトリ (route.ts・route.test.ts) が無い", () => {
    const dir = path.join(API_DIR, "stripe", "verify-session");
    expect(existsSync(path.join(dir, "route.ts"))).toBe(false);
    expect(existsSync(path.join(dir, "route.test.ts"))).toBe(false);
    expect(existsSync(dir)).toBe(false);
  });

  it("src の中に /api/stripe/verify-session を呼ぶコードが無い", () => {
    const SRC = path.resolve(import.meta.dirname, "..");
    const self = path.resolve(import.meta.filename);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry) && full !== self && readFileSync(full, "utf8").includes("verify-session")) {
          offenders.push(path.relative(SRC, full));
        }
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});

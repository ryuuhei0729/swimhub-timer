/**
 * Sprint Contract V19 (M-9) — swimhub-timer
 *
 * 検証観点:
 *   - stripe_customer_id が DB 未キャッシュのとき、user.id の UUID 形式を検証する
 *   - 不正形式 ID は 400 "不正なユーザーIDです" を返し、
 *     stripe.customers.search が一度も呼ばれないこと
 *   - 正常 UUID は search に到達する (400 にならない)
 *
 * timer の認証パターン: createServerComponentClient → supabase.auth.getUser()
 */

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createApiWorld,
  createStripeFake,
  type ApiWorld,
  type StripeFake,
  type WriteOutcome,
} from "@/__tests__/fixtures/apiRouteFakes";

vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerComponentClient: vi.fn(),
  // F2-1: customer id の保存は admin クライアントで行う
  createAdminClient: vi.fn(),
}));

// F7-1: verifyAuth (@/lib/api-helpers) を通すようになっても読み込めるように
vi.mock("server-only", () => ({}));

function makeRequest(): NextRequest {
  return new NextRequest("http://localhost/api/stripe/portal", {
    method: "POST",
    headers: { "Content-Type": "application/json", referer: "http://localhost/ja/settings" },
  });
}

function makeMockSupabase(uid: string, authError: Error | null = null) {
  return {
    // F7-1: 保護者の判定 (is_guardian_account) は「保護者でない」を返す
    rpc: vi.fn().mockResolvedValue({ data: false, error: null }),
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: authError ? { user: null } : { user: { id: uid, email: "test@example.com" } },
        error: authError,
      }),
    },
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          // stripe_customer_id 未キャッシュ → UUID 検証経路に入る
          single: vi.fn().mockResolvedValue({ data: { stripe_customer_id: null }, error: null }),
        }),
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    }),
  };
}

describe("POST /api/stripe/portal (timer) — UUID 検証 (V19)", () => {
  let mockGetStripe: ReturnType<typeof vi.fn>;
  let mockCreateServerComponentClient: ReturnType<typeof vi.fn>;
  let customersSearchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetAllMocks();

    const stripeModule = await import("@/lib/stripe");
    mockGetStripe = vi.mocked(stripeModule.getStripe);
    customersSearchMock = vi.fn().mockResolvedValue({ data: [{ id: "cus_test123" }] });
    mockGetStripe.mockReturnValue({
      customers: { search: customersSearchMock },
      billingPortal: {
        sessions: { create: vi.fn().mockResolvedValue({ url: "https://billing.stripe.com/x" }) },
      },
    });

    const supabaseModule = await import("@/lib/supabase/server");
    mockCreateServerComponentClient = vi.mocked(supabaseModule.createServerComponentClient);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("不正 user.id は 400 を返し stripe.customers.search を呼ばない", () => {
    const invalidIds = [
      { label: '"invalid" 文字列', id: "invalid" },
      { label: "空文字", id: "" },
      { label: "SQL インジェクション断片", id: "' OR '1'='1" },
      { label: "ハイフンなし 32 桁 hex", id: "550e8400e29b41d4a716446655440000" },
    ];

    for (const { label, id } of invalidIds) {
      it(`${label} → 400 "不正なユーザーIDです"`, async () => {
        mockCreateServerComponentClient.mockResolvedValue(makeMockSupabase(id));
        const { POST } = await import("./route");
        const res = await POST(makeRequest());
        expect(res.status).toBe(400);
        const json = await res.json();
        expect(json.error).toBe("不正なユーザーIDです");
        expect(customersSearchMock).not.toHaveBeenCalled();
      });
    }
  });

  it("有効 UUID は UUID 検証を通過し stripe.customers.search に到達する", async () => {
    mockCreateServerComponentClient.mockResolvedValue(
      makeMockSupabase("550e8400-e29b-41d4-a716-446655440000"),
    );
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(customersSearchMock).toHaveBeenCalledTimes(1);
    expect(res.status).not.toBe(400);
  });

  it("未認証リクエストは 401 を返す", async () => {
    mockCreateServerComponentClient.mockResolvedValue(
      makeMockSupabase("", new Error("not authenticated")),
    );
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    expect(res.status).toBe(401);
    expect(customersSearchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Sprint Contract (2026-12-11 セキュリティ修正) F2-1 — stripe_customer_id を admin クライアントで保存する。
// 本人のクライアントからの UPDATE は RLS で「エラー無し・0行」になり、黙って捨てられていた。
// 保存がエラーか0行なら、ポータルの URL を返さずにエラーにする。偽 DB の決まりは apiRouteFakes の冒頭を参照。
// ---------------------------------------------------------------------------
describe("F2-1 POST /api/stripe/portal (timer) — customer id の保存", () => {
  let api: ApiWorld;
  let stripe: StripeFake;

  async function setupPortal(init: { savedCustomerId?: string | null; adminWrite?: WriteOutcome; searchIds?: string[] }) {
    api = createApiWorld({
      adminWrite: init.adminWrite ?? "ok",
      subscriptionRow: { plan: "premium", status: "active", trial_start: null, stripe_customer_id: init.savedCustomerId ?? null },
    });
    stripe = createStripeFake({ searchIds: init.searchIds ?? [] });
    const stripeModule = await import("@/lib/stripe");
    vi.mocked(stripeModule.getStripe).mockReturnValue(stripe as unknown as ReturnType<typeof stripeModule.getStripe>);
    const server = await import("@/lib/supabase/server");
    vi.mocked(server.createServerComponentClient).mockResolvedValue(
      api.sessionClient as unknown as Awaited<ReturnType<typeof server.createServerComponentClient>>,
    );
    vi.mocked(server.createAdminClient).mockReturnValue(
      api.adminClient as unknown as ReturnType<typeof server.createAdminClient>,
    );
  }

  async function post() {
    const { POST } = await import("./route");
    const res = await POST(makeRequest());
    return { res, body: (await res.json()) as { url?: string; error?: string } };
  }

  it("未保存で Stripe の検索で見つかった顧客を、admin で本人の行に保存し、その顧客でポータルを作る", async () => {
    await setupPortal({ searchIds: ["cus_found"] });
    const { res, body } = await post();

    expect(res.status).toBe(200);
    expect(body.url).toBe("https://billing.stripe.com/p/session/test");
    const writes = api.adminCustomerIdWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.payload).toMatchObject({ stripe_customer_id: "cus_found" });
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_found" }),
    );
  });

  it.each<[string, WriteOutcome]>([
    ["保存がエラー", "error"],
    ["保存が0行 (行が無い)", "zero-rows"],
  ])("%s ならポータルの URL を返さずエラーにする", async (_label, adminWrite) => {
    await setupPortal({ searchIds: ["cus_found"], adminWrite });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { res, body } = await post();

    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(body.url).toBeUndefined();
    expect(api.adminCustomerIdWrites()).toHaveLength(1);
    consoleError.mockRestore();
  });

  it("保存済みの customer id があれば、検索も保存もせずにその顧客でポータルを作る (従来どおり)", async () => {
    await setupPortal({ savedCustomerId: "cus_saved", searchIds: ["cus_other"] });
    const { res } = await post();

    expect(res.status).toBe(200);
    expect(stripe.customers.search).not.toHaveBeenCalled();
    expect(api.adminCustomerIdWrites()).toEqual([]);
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_saved" }),
    );
  });

  it("未保存で検索でも見つからなければ 404 (従来どおり。保存もしない)", async () => {
    await setupPortal({ searchIds: [] });
    const { res, body } = await post();

    expect(res.status).toBe(404);
    expect(body.url).toBeUndefined();
    expect(api.adminCustomerIdWrites()).toEqual([]);
  });
});

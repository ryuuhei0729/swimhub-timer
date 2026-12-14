// QA (Sprint Contract V-03): DELETE /api/user/delete のストレージ削除失敗時の
// フェイルクローズ動作を検証する。
//
// 観点:
//   1. delete-user-storage Edge Function 呼び出しがリトライしても失敗し続けた場合、
//      auth.admin.deleteUser() が一切呼ばれないこと。
//   2. 呼び出し元は 500 を返すこと。
//   3. リトライは最大3回まで試行されること。
//   4. Stripe 解約が成功した後でもストレージ削除が失敗すれば deleteUser は呼ばれない
//      (Stripe → ストレージ → deleteUser の順序どおり後段で止まること)。
//   5. 認証が無効な場合、ストレージ削除にもdeleteUserにも到達しないこと。
//
// トートロジー回避: 実ルートハンドラ (DELETE) を import し、依存
// (@/lib/api-helpers の verifyAuth, @/lib/supabase/server の createAdminClient,
// @/lib/stripe の getStripe) のみを vi.mock で差し替える。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";

const verifyAuthMock = vi.fn();
vi.mock("@/lib/api-helpers", () => ({
  verifyAuth: (...args: unknown[]) => verifyAuthMock(...args),
}));

const stripeSubscriptionsListMock = vi.fn();
const stripeSubscriptionsCancelMock = vi.fn();
const stripeCustomersDelMock = vi.fn();
const stripeCustomersSearchMock = vi.fn();

vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(() => ({
    subscriptions: {
      list: (...args: unknown[]) => stripeSubscriptionsListMock(...args),
      cancel: (...args: unknown[]) => stripeSubscriptionsCancelMock(...args),
    },
    customers: {
      del: (...args: unknown[]) => stripeCustomersDelMock(...args),
      search: (...args: unknown[]) => stripeCustomersSearchMock(...args),
    },
  })),
}));

const subscriptionSelectMock = vi.fn();
const functionsInvokeMock = vi.fn();
const deleteUserMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === "user_subscriptions") {
        return {
          select: () => ({
            eq: () => ({
              single: () => subscriptionSelectMock(),
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
    functions: { invoke: (...args: unknown[]) => functionsInvokeMock(...args) },
    auth: { admin: { deleteUser: (...args: unknown[]) => deleteUserMock(...args) } },
  })),
}));

import { DELETE } from "@/app/api/user/delete/route";

// F2-2 で、customer id が未保存のときは uid を UUID として検証してから Stripe を検索する。
// 本物の uid (auth.users.id) と同じく UUID にしておく (UUID でない uid は「検索できない」側の別テストで扱う)
const VALID_UID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

function makeAuthedRequest(): NextRequest {
  return new NextRequest("http://localhost/api/user/delete", {
    method: "DELETE",
    headers: { Authorization: "Bearer valid-access-token" },
  });
}

describe("DELETE /api/user/delete (timer) - ストレージ削除失敗時のフェイルクローズ", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    verifyAuthMock.mockReset();
    subscriptionSelectMock.mockReset().mockResolvedValue({ data: { stripe_customer_id: null } });
    functionsInvokeMock.mockReset();
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    stripeSubscriptionsListMock.mockReset().mockResolvedValue({ data: [] });
    stripeSubscriptionsCancelMock.mockReset().mockResolvedValue({});
    stripeCustomersDelMock.mockReset().mockResolvedValue({});
    stripeCustomersSearchMock.mockReset().mockResolvedValue({ data: [] });
    verifyAuthMock.mockResolvedValue({ result: { uid: VALID_UID, email: "a@example.com" } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("Stripe顧客が無いユーザーで、ストレージ削除が3回とも失敗したら deleteUser を呼ばず500を返す", async () => {
    functionsInvokeMock.mockResolvedValue({
      data: null,
      error: { message: "edge function down" },
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(500);
    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).not.toHaveBeenCalled();
  });

  it("Stripe顧客ありでStripe解約に成功しても、ストレージ削除が失敗すれば deleteUser は呼ばれない", async () => {
    subscriptionSelectMock.mockResolvedValue({ data: { stripe_customer_id: "cus_test_123" } });
    functionsInvokeMock.mockResolvedValue({ data: null, error: { message: "edge function down" } });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(500);
    expect(stripeCustomersDelMock).toHaveBeenCalledWith("cus_test_123");
    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).not.toHaveBeenCalled();
  });

  it("3回目のリトライで成功したら deleteUser が呼ばれ200が返る", async () => {
    functionsInvokeMock
      .mockResolvedValueOnce({ data: null, error: { message: "cold start" } })
      .mockResolvedValueOnce({ data: null, error: { message: "cold start" } })
      .mockResolvedValueOnce({ data: { success: true }, error: null });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;
    const body = await response.json();

    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
  });

  it("認証が無効な場合、ストレージ削除にもdeleteUserにも到達しない", async () => {
    const { NextResponse } = await import("next/server");
    verifyAuthMock.mockResolvedValue({
      error: NextResponse.json({ error: "認証が必要です" }, { status: 401 }),
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(401);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  });
});

// QA追記 (PM依頼): isUserAlreadyDeletedError による deleteUser 冪等性の固定。
// ローカル GoTrue で実測した実物の AuthApiError の形
// ({ __isAuthError: true, name: "AuthApiError", status: 404, code: "user_not_found" })
// に基づく。判定が広すぎないことも併せて固定する (swim-hub/scanner と同一の観点)。
describe("DELETE /api/user/delete (timer) - deleteUser 冪等性 (already-deleted は成功扱い)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    verifyAuthMock.mockReset();
    subscriptionSelectMock.mockReset().mockResolvedValue({ data: { stripe_customer_id: null } });
    functionsInvokeMock.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockReset();
    stripeCustomersSearchMock.mockReset().mockResolvedValue({ data: [] });
    verifyAuthMock.mockResolvedValue({ result: { uid: VALID_UID, email: "a@example.com" } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("実測したGoTrueの形 (status:404, code:user_not_found) では200になり退会成功扱いになる", async () => {
    deleteUserMock.mockResolvedValue({
      error: {
        __isAuthError: true,
        name: "AuthApiError",
        status: 404,
        code: "user_not_found",
        message: "User not found",
      },
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;
    const body = (await response.json()) as { success: boolean };

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
  });

  it("status:500 (無関係なエラー) では従来通り500になる", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 500, code: "unexpected_failure", message: "boom" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("status:404だがcodeがuser_not_found以外なら500になる (codeも見ていることの証明)", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 404, code: "some_other_not_found", message: "not found but different" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("code:user_not_foundだがstatusが404以外なら500になる (statusも見ていることの証明)", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 400, code: "user_not_found", message: "malformed" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("status/codeを持たない汎用エラーでは500になる (すべてのエラーを成功扱いにしていないことの証明)", async () => {
    deleteUserMock.mockResolvedValue({ error: { message: "generic network error" } });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Sprint Contract (2026-12-11 セキュリティ修正) F2-2 — 退会で Stripe の請求が止まる (timer)。
// checkout・portal が本人のクライアントで customer id を保存していたため (RLS で0行)、保存が null のまま
// Stripe で課金している利用者がいる可能性がある。stripe_customer_id が null のときは metadata.supabase_user_id で
// Stripe を検索し、見つかった顧客を削除してから auth ユーザーを消す。uid は UUID 形式を検証してから検索に渡す。
// Stripe の失敗時は退会を中断する (従来の保存済みの場合と同じ)。
// ---------------------------------------------------------------------------
describe("F2-2 DELETE /api/user/delete (timer) — customer id が未保存なら Stripe を検索して削除する", () => {
  const SEARCH_QUERY = `metadata["supabase_user_id"]:"${VALID_UID}"`;

  beforeEach(() => {
    vi.useFakeTimers();
    verifyAuthMock.mockReset().mockResolvedValue({ result: { uid: VALID_UID, email: "a@example.com" } });
    subscriptionSelectMock.mockReset().mockResolvedValue({ data: { stripe_customer_id: null } });
    functionsInvokeMock.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    stripeSubscriptionsListMock.mockReset().mockResolvedValue({ data: [{ id: "sub_active" }] });
    stripeSubscriptionsCancelMock.mockReset().mockResolvedValue({});
    stripeCustomersDelMock.mockReset().mockResolvedValue({ deleted: true });
    stripeCustomersSearchMock.mockReset().mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function runDelete() {
    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    return promise;
  }

  it("保存が null で、検索で見つかった顧客を削除してから auth ユーザーを消す (200)", async () => {
    stripeCustomersSearchMock.mockResolvedValue({ data: [{ id: "cus_found" }] });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(stripeCustomersSearchMock).toHaveBeenCalledTimes(1);
    expect(stripeCustomersSearchMock).toHaveBeenCalledWith(expect.objectContaining({ query: SEARCH_QUERY }));
    expect(stripeCustomersDelMock).toHaveBeenCalledWith("cus_found");
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
    // 顧客の削除が auth ユーザーの削除より先
    expect(stripeCustomersDelMock.mock.invocationCallOrder[0]!).toBeLessThan(
      deleteUserMock.mock.invocationCallOrder[0]!,
    );
  });

  it("検索で複数見つかったら、全部の顧客を削除する (どれかに購読が残ると請求が続く)", async () => {
    stripeCustomersSearchMock.mockResolvedValue({ data: [{ id: "cus_a" }, { id: "cus_b" }] });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(stripeCustomersDelMock.mock.calls.map((c) => c[0]).sort()).toEqual(["cus_a", "cus_b"]);
  });

  it("保存が null で、検索でも見つからなければ Stripe の顧客は消さずに退会できる (200)", async () => {
    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(stripeCustomersSearchMock).toHaveBeenCalledWith(expect.objectContaining({ query: SEARCH_QUERY }));
    expect(stripeCustomersDelMock).not.toHaveBeenCalled();
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it("検索が失敗したら退会を中断する (500・auth ユーザーもストレージも消さない)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    stripeCustomersSearchMock.mockRejectedValue(new Error("stripe down"));

    const response = await runDelete();

    expect(response.status).toBe(500);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("見つかった顧客の削除が失敗したら退会を中断する (500・auth ユーザーを消さない)", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    stripeCustomersSearchMock.mockResolvedValue({ data: [{ id: "cus_found" }] });
    stripeCustomersDelMock.mockRejectedValue(new Error("stripe down"));

    const response = await runDelete();

    expect(response.status).toBe(500);
    expect(deleteUserMock).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("保存済みなら検索せずに、保存された顧客を削除する (従来どおり)", async () => {
    subscriptionSelectMock.mockResolvedValue({ data: { stripe_customer_id: "cus_saved" } });
    stripeCustomersSearchMock.mockResolvedValue({ data: [{ id: "cus_other" }] });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(stripeCustomersSearchMock).not.toHaveBeenCalled();
    expect(stripeCustomersDelMock.mock.calls).toEqual([["cus_saved"]]);
  });

  it.each([
    ["UUID でない文字列", "timer-user-under-test"],
    ["検索クエリを壊す引用符入り", `${VALID_UID}" OR metadata["x"]:"y`],
    ["空文字", ""],
  ])("uid が %s なら検索に渡さず、退会も進めない", async (_label, uid) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    verifyAuthMock.mockResolvedValue({ result: { uid, email: "a@example.com" } });

    const response = await runDelete();

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(stripeCustomersSearchMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Sprint Contract v3 の差し戻し R3 — 退会で Stripe の顧客が「既に無い」なら退会を続ける (timer)。
// 顧客削除・購読の一覧・購読の解約が resource_missing (StripeInvalidRequestError, code: "resource_missing",
// statusCode 404) で失敗しても、目的 (課金が止まっている) は達成済みなので auth ユーザーまで消す。
// それ以外の Stripe のエラーは従来どおり退会を中断する (500・deleteUser を呼ばない)。
// エラーは本物の stripe パッケージのクラスで作る (実装が instanceof・type・code のどれで見ても本番と同じ形になる)。
// ---------------------------------------------------------------------------
describe("R3 DELETE /api/user/delete (timer) — Stripe の顧客が既に無いときは退会を続ける", () => {
  const resourceMissing = (what: string) =>
    new Stripe.errors.StripeInvalidRequestError({
      message: `No such ${what}: 'x'`,
      code: "resource_missing",
      statusCode: 404,
      type: "invalid_request_error",
    });

  beforeEach(() => {
    vi.useFakeTimers();
    verifyAuthMock.mockReset().mockResolvedValue({ result: { uid: VALID_UID, email: "a@example.com" } });
    subscriptionSelectMock.mockReset().mockResolvedValue({ data: { stripe_customer_id: "cus_saved" } });
    functionsInvokeMock.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    stripeSubscriptionsListMock.mockReset().mockResolvedValue({ data: [{ id: "sub_active" }] });
    stripeSubscriptionsCancelMock.mockReset().mockResolvedValue({});
    stripeCustomersDelMock.mockReset().mockResolvedValue({ deleted: true });
    stripeCustomersSearchMock.mockReset().mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function runDelete() {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;
    consoleError.mockRestore();
    consoleWarn.mockRestore();
    return response;
  }

  it("保存済みの顧客の削除が resource_missing なら、退会を続けて auth ユーザーを消す (200)", async () => {
    stripeCustomersDelMock.mockRejectedValue(resourceMissing("customer"));

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(functionsInvokeMock).toHaveBeenCalled();
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it("購読の一覧が resource_missing (顧客が既に無い) でも、退会を続けて auth ユーザーを消す (200)", async () => {
    stripeSubscriptionsListMock.mockRejectedValue(resourceMissing("customer"));

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it("購読の解約が resource_missing (購読が既に無い) でも、退会を続けて auth ユーザーを消す (200)", async () => {
    stripeSubscriptionsCancelMock.mockRejectedValue(resourceMissing("subscription"));

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  // reviewer の指摘: Stripe はパラメータで渡した ID が無いとき (subscriptions.list の customer など) は
  // 404 ではなく 400 + code "resource_missing" (param つき) を返すことがある (未実測)。判定は code だけで行う
  const resourceMissingParam = (param: string) =>
    new Stripe.errors.StripeInvalidRequestError({
      message: `No such customer: 'cus_saved'`,
      code: "resource_missing",
      statusCode: 400,
      param,
      type: "invalid_request_error",
    });

  it("購読の一覧が 400 + resource_missing (param: customer) でも、退会を続けて auth ユーザーを消す (200)", async () => {
    stripeSubscriptionsListMock.mockRejectedValue(resourceMissingParam("customer"));

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(functionsInvokeMock).toHaveBeenCalled();
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it("購読の解約が 400 + resource_missing でも、退会を続けて auth ユーザーを消す (200)", async () => {
    stripeSubscriptionsCancelMock.mockRejectedValue(resourceMissingParam("subscription"));

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it("検索で複数見つかり、1件目が resource_missing でも、残りの顧客も削除して退会を続ける", async () => {
    subscriptionSelectMock.mockResolvedValue({ data: { stripe_customer_id: null } });
    stripeCustomersSearchMock.mockResolvedValue({ data: [{ id: "cus_gone" }, { id: "cus_alive" }] });
    stripeCustomersDelMock.mockImplementation(async (id: unknown) => {
      if (id === "cus_gone") throw resourceMissing("customer");
      return { deleted: true };
    });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(stripeCustomersDelMock.mock.calls.map((c) => c[0]).sort()).toEqual(["cus_alive", "cus_gone"]);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_UID);
  });

  it.each([
    [
      "同じ StripeInvalidRequestError でも code が resource_missing 以外 (400)",
      () =>
        new Stripe.errors.StripeInvalidRequestError({
          message: "Invalid customer",
          code: "parameter_invalid",
          statusCode: 400,
          type: "invalid_request_error",
        }),
    ],
    [
      "Stripe 側の障害 (StripeAPIError 500)",
      () => new Stripe.errors.StripeAPIError({ message: "api error", statusCode: 500, type: "api_error" }),
    ],
    [
      "通信エラー (StripeConnectionError)",
      () => new Stripe.errors.StripeConnectionError({ message: "connection reset", type: "api_error" }),
    ],
    ["文言に resource_missing を含むだけの普通の Error", () => new Error("resource_missing: No such customer")],
  ])("%s では従来どおり退会を中断する (500・auth ユーザーを消さない)", async (_label, makeError) => {
    stripeCustomersDelMock.mockRejectedValue(makeError());

    const response = await runDelete();

    expect(response.status).toBe(500);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  });
});

/**
 * API ルート (src/app/api/**) のテスト用の偽 Supabase クライアントと偽 Stripe。
 * vitest.config の include は *.test.* / *.spec.* だけなので、テストとしては集めない。
 *
 * 使い方: テストファイル側で
 *   vi.mock("server-only", () => ({}));
 *   vi.mock("@/lib/supabase/server", () => ({ createServerComponentClient: vi.fn(), createAdminClient: vi.fn() }));
 *   vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));   // Bearer の経路を通すとき
 *   vi.mock("@/lib/stripe", () => ({ getStripe: vi.fn() }));
 * とし、beforeEach で createApiWorld() の sessionClient / adminClient / stripe を各モックの戻り値にする。
 *
 * 偽 DB の決まり (本番の PostgREST・RLS に合わせる):
 *  - user_subscriptions の SELECT は、本人のクライアントでも admin でも world.subscriptionRow を返す
 *  - 本人のクライアントからの user_subscriptions への書き込みは、利用者向けの UPDATE ポリシーが無いので
 *    常に「エラー無し・0行」になる (F2 の原因そのもの)
 *  - admin の書き込みは world.adminWrite ("ok" | "zero-rows" | "error") で結果を決める。
 *    0行を見分けられるのは .select() で返り値を取ったときか、{ count: "exact" } を付けたときだけ (本物と同じ)
 *  - 本人のクライアントの rpc("is_guardian_account") は world.guardian で答える。
 *    admin (service_role) には auth.uid() が無いので、is_guardian_account は常に false を返す
 *  - 書き込みと rpc の呼び出しは、どのクライアントからかと引数ごと writes / rpcCalls に記録する
 *    (引数を捨てるモックにしない)
 */
import { vi } from "vitest";

export const UID = "550e8400-e29b-41d4-a716-446655440000";
export const EMAIL = "swimmer@example.com";

/** true / false / null: 判定結果 (null は「保護者でない」)。"error": PostgREST がエラーを返す (通信エラー等)。"throw": 例外を投げる */
export type GuardianAnswer = boolean | null | "error" | "throw";
export type WriteOutcome = "ok" | "zero-rows" | "error";
export type ClientKind = "session" | "admin";

export interface WriteCall {
  client: ClientKind;
  table: string;
  op: "update" | "upsert" | "insert";
  payload: unknown;
  options: unknown;
  filters: [string, unknown][];
}

export interface RpcCall {
  client: ClientKind;
  name: string;
  args: unknown;
}

export interface ApiWorldInit {
  /** null なら未ログイン (getUser がエラーを返す) */
  uid?: string | null;
  guardian?: GuardianAnswer;
  subscriptionRow?: Record<string, unknown> | null;
  adminWrite?: WriteOutcome;
}

type Filter = [string, unknown];

export function createApiWorld(init: ApiWorldInit = {}) {
  const world = {
    uid: init.uid === undefined ? UID : init.uid,
    guardian: (init.guardian === undefined ? false : init.guardian) as GuardianAnswer,
    subscriptionRow: (init.subscriptionRow === undefined
      ? { plan: "free", status: null, trial_start: null, stripe_customer_id: null }
      : init.subscriptionRow) as Record<string, unknown> | null,
    adminWrite: (init.adminWrite ?? "ok") as WriteOutcome,
    writes: [] as WriteCall[],
    rpcCalls: [] as RpcCall[],
  };

  function builder(client: ClientKind, table: string) {
    const st: {
      op: "select" | "update" | "upsert" | "insert";
      payload: unknown;
      options: { count?: string } | undefined;
      filters: Filter[];
      returning: boolean;
      single: null | "single" | "maybe";
      result: Promise<unknown> | null;
    } = { op: "select", payload: undefined, options: undefined, filters: [], returning: false, single: null, result: null };

    const resolveSelect = () => {
      const row = table === "user_subscriptions" ? world.subscriptionRow : null;
      const rows = row ? [row] : [];
      if (st.single === "single") {
        return row
          ? { data: row, error: null }
          : { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } };
      }
      if (st.single === "maybe") return { data: row, error: null };
      return { data: rows, error: null, count: st.options?.count ? rows.length : null };
    };

    const resolveWrite = () => {
      world.writes.push({
        client,
        table,
        op: st.op as WriteCall["op"],
        payload: st.payload,
        options: st.options,
        filters: [...st.filters],
      });
      // 本人のクライアントは user_subscriptions を書けない (RLS で 0 行・エラー無し)
      const outcome: WriteOutcome =
        client === "session" && table === "user_subscriptions" ? "zero-rows" : world.adminWrite;
      if (outcome === "error") {
        return { data: null, error: { code: "XX000", message: "db write failed" }, count: null, status: 500 };
      }
      const n = outcome === "ok" ? 1 : 0;
      const rows = n ? [{ id: world.uid, ...(st.payload as object) }] : [];
      const count = st.options?.count ? n : null;
      if (!st.returning) return { data: null, error: null, count, status: 204 };
      if (st.single === "single") {
        return n
          ? { data: rows[0], error: null, count }
          : { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, count };
      }
      if (st.single === "maybe") return { data: rows[0] ?? null, error: null, count };
      return { data: rows, error: null, count, status: 200 };
    };

    const run = () => {
      st.result ??= Promise.resolve(st.op === "select" ? resolveSelect() : resolveWrite());
      return st.result;
    };

    const b = {
      select(_cols?: string, options?: { count?: string }) {
        if (st.op === "select") st.options = options;
        else st.returning = true;
        return b;
      },
      update(payload: unknown, options?: { count?: string }) {
        st.op = "update";
        st.payload = payload;
        st.options = options;
        return b;
      },
      upsert(payload: unknown, options?: { count?: string }) {
        st.op = "upsert";
        st.payload = payload;
        st.options = options;
        return b;
      },
      insert(payload: unknown, options?: { count?: string }) {
        st.op = "insert";
        st.payload = payload;
        st.options = options;
        return b;
      },
      eq(column: string, value: unknown) {
        st.filters.push([column, value]);
        return b;
      },
      match(obj: Record<string, unknown>) {
        for (const [k, v] of Object.entries(obj)) st.filters.push([k, v]);
        return b;
      },
      limit() {
        return b;
      },
      single() {
        st.single = "single";
        return b;
      },
      maybeSingle() {
        st.single = "maybe";
        return b;
      },
      then(onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return run().then(onFulfilled, onRejected);
      },
    };
    return b;
  }

  async function sessionRpc(name: string, args?: unknown) {
    world.rpcCalls.push({ client: "session", name, args });
    if (name !== "is_guardian_account") {
      return { data: null, error: { code: "PGRST202", message: `unexpected rpc ${name}` } };
    }
    if (world.guardian === "throw") throw new TypeError("fetch failed");
    if (world.guardian === "error") {
      return { data: null, error: { code: "", message: "TypeError: fetch failed", details: "", hint: "" }, status: 0 };
    }
    return { data: world.guardian, error: null, status: 200 };
  }

  async function adminRpc(name: string, args?: unknown) {
    world.rpcCalls.push({ client: "admin", name, args });
    // service_role には auth.uid() が無いので is_guardian_account は false になる
    return { data: false, error: null, status: 200 };
  }

  const sessionClient = {
    auth: {
      getUser: vi.fn(async () =>
        world.uid === null
          ? { data: { user: null }, error: { message: "Auth session missing!", status: 401 } }
          : { data: { user: { id: world.uid, email: EMAIL } }, error: null },
      ),
    },
    from: vi.fn((table: string) => builder("session", table)),
    rpc: vi.fn(sessionRpc),
  };

  const adminClient = {
    from: vi.fn((table: string) => builder("admin", table)),
    rpc: vi.fn(adminRpc),
    functions: { invoke: vi.fn(async () => ({ data: { success: true }, error: null })) },
    auth: { admin: { deleteUser: vi.fn(async () => ({ error: null })) } },
  };

  /** admin から user_subscriptions に stripe_customer_id を書いた呼び出しのうち、本人の行を狙ったもの */
  function adminCustomerIdWrites(): WriteCall[] {
    return world.writes.filter((w) => {
      if (w.client !== "admin" || w.table !== "user_subscriptions") return false;
      const payload = (Array.isArray(w.payload) ? w.payload[0] : w.payload) as Record<string, unknown> | undefined;
      if (!payload || !("stripe_customer_id" in payload)) return false;
      const targetsOwnRow =
        w.filters.some(([c, v]) => c === "id" && v === world.uid) ||
        (w.op === "upsert" && payload.id === world.uid && w.filters.length === 0);
      return targetsOwnRow;
    });
  }

  return { world, sessionClient, adminClient, adminCustomerIdWrites };
}

export type ApiWorld = ReturnType<typeof createApiWorld>;

export interface StripeFakeInit {
  /** customers.search の結果の顧客 id */
  searchIds?: string[];
  activeSubscriptionIds?: string[];
}

export function createStripeFake(init: StripeFakeInit = {}) {
  const stripe = {
    customers: {
      search: vi.fn<(params: { query: string }) => Promise<{ data: { id: string }[] }>>(async () => ({
        data: (init.searchIds ?? []).map((id) => ({ id })),
      })),
      create: vi.fn(async () => ({ id: "cus_created" })),
      del: vi.fn(async (id: string) => ({ id, deleted: true })),
    },
    subscriptions: {
      list: vi.fn(async () => ({ data: (init.activeSubscriptionIds ?? []).map((id) => ({ id })) })),
      cancel: vi.fn(async (id: string) => ({ id, status: "canceled" })),
    },
    checkout: {
      sessions: {
        create: vi.fn(async () => ({ url: "https://checkout.stripe.com/c/pay/cs_test" })),
      },
    },
    billingPortal: {
      sessions: {
        create: vi.fn(async () => ({ url: "https://billing.stripe.com/p/session/test" })),
      },
    },
  };
  return stripe;
}

export type StripeFake = ReturnType<typeof createStripeFake>;

/** Stripe のどの API も呼ばれていない */
export function stripeCallCount(stripe: StripeFake): number {
  return (
    stripe.customers.search.mock.calls.length +
    stripe.customers.create.mock.calls.length +
    stripe.customers.del.mock.calls.length +
    stripe.subscriptions.list.mock.calls.length +
    stripe.subscriptions.cancel.mock.calls.length +
    stripe.checkout.sessions.create.mock.calls.length +
    stripe.billingPortal.sessions.create.mock.calls.length
  );
}

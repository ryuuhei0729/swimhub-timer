/**
 * updateSession (src/lib/supabase/middleware.ts) の「ログイン済みなら入口からホームへ」 — ログインと新規登録の入口を
 * 1画面にまとめる Sprint Contract (swim-hub/docs/specs/auth-entry.md) の T web。
 *   成功条件 13: ログイン済みで入口 (/[locale]/login)・メール画面 (/[locale]/login/email) に来るとホーム (/[locale]) へ送る
 *   2-3        : /[locale]/update-password は対象に入れない (再設定のリンクで来た人はログイン済みのセッションを持つ)
 *   未ログインなら入口もメール画面もそのまま開ける
 *
 * セキュリティヘッダー・CSP (src/middleware.ts) は src/__tests__/middleware.test.ts で、updateSession をモックして見ている。
 * ここでは updateSession 本体を通し、@supabase/ssr の getUser だけを差し替える。
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({ auth: { getUser } })),
}));

import { updateSession } from "../middleware";

const ORIGIN = "http://localhost:3000";
const USER = { id: "user-1", email: "swimmer@example.com" };

function signedIn(yes: boolean) {
  getUser.mockResolvedValue({ data: { user: yes ? USER : null }, error: null });
}

async function visit(path: string) {
  return updateSession(new NextRequest(`${ORIGIN}${path}`));
}

function redirectedTo(res: Response): string | null {
  return res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
}

beforeEach(() => {
  getUser.mockReset();
});

describe("ログイン済み: 入口とメール画面からホームへ", () => {
  it.each([
    ["/ja/login", "/ja"],
    ["/en/login", "/en"],
    ["/ja/login/email", "/ja"],
    ["/de/login/email", "/de"],
  ])("%s → %s", async (path, home) => {
    signedIn(true);
    expect(redirectedTo(await visit(path))).toBe(`${ORIGIN}${home}`);
  });

  it("境界: クエリ付きのメール画面 (/ja/login/email?x=1) もホームへ", async () => {
    signedIn(true);
    expect(redirectedTo(await visit("/ja/login/email?x=1"))).toBe(`${ORIGIN}/ja`);
  });
});

describe("ログイン済み: update-password はホームへ送らない", () => {
  it.each(["/ja/update-password", "/en/update-password"])("%s はそのまま開く", async (path) => {
    signedIn(true);
    expect(redirectedTo(await visit(path))).toBeNull();
  });
});

describe("未ログイン: 入口・メール画面・再設定はそのまま開く", () => {
  it.each(["/ja/login", "/ja/login/email", "/ja/reset-password", "/ja/update-password"])(
    "%s",
    async (path) => {
      signedIn(false);
      expect(redirectedTo(await visit(path))).toBeNull();
    },
  );
});

describe("境界: 入口に似た別のパスは対象にしない", () => {
  it.each(["/ja/login-help", "/ja/loginx/email"])("ログイン済みでも %s はそのまま", async (path) => {
    signedIn(true);
    expect(redirectedTo(await visit(path))).toBeNull();
  });
});

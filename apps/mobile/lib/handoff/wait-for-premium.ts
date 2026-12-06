/**
 * 購入後、`user_subscriptions` (RevenueCat の webhook 経由で更新される) に Premium が反映されるのを待つ。
 * check が true を返したらすぐ true、maxAttempts 回確かめても反映されなければ false。
 */
export async function waitForPremiumReflection(
  check: () => Promise<boolean>,
  { intervalMs = 3000, maxAttempts = 6 }: { intervalMs?: number; maxAttempts?: number } = {},
): Promise<boolean> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
    if (await check()) return true;
  }
  return false;
}

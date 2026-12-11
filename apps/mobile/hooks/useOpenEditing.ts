import { useCallback } from "react";
import { useNavigationContainerRef, useRouter } from "expo-router";
import { hasEditingRoute } from "../lib/handoff/measure-link";

/**
 * 編集の画面 (editor・capture) を開く。スタックのどこかに古い編集の画面が残っていれば、
 * 先にホームまで閉じてから開く。編集の画面どうしは同じ editor-store を使うので、2つ重なると
 * 再生位置やスプリットが壊れる。計測の依頼の受け口 (MeasureLinkHandler) が普段は防ぐが、
 * それをすり抜けた経路があっても、ここで必ず1つにする。
 * (dangerouslySingular は2つ目を積まない代わりに古い画面をそのまま使い回すので使わない)
 */
export function useOpenEditing(): (href: "/editor" | "/capture") => void {
  const router = useRouter();
  const navigationRef = useNavigationContainerRef();
  return useCallback(
    (href) => {
      const state = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
      if (hasEditingRoute(state) && router.canDismiss()) router.dismissAll();
      router.push(href);
    },
    [router, navigationRef],
  );
}

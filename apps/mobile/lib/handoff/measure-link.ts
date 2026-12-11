import { parseMeasureUrl, type MeasureRequest } from "./measure-url";

/**
 * 起動中 (warm) に SwimHub から計測の依頼 (`swimhubtimer://measure`) が届いたときの扱い。
 *
 * expo-router に任せると、依頼の URL は今の画面の上に /measure を積み、そこから
 * ホームへ移る。編集中だとスタックが「ホーム → 編集 → ホーム」になり、その上で次の動画を
 * 開くと編集画面が2つ重なる。編集画面どうしは同じ editor-store を使うので、再生位置や
 * スプリットが壊れる。そこで warm の依頼は expo-router に遷移させず (app/+native-intent.tsx が
 * null を返す)、ここで「編集中の動画を閉じてよいか」を確かめてから切り替える。
 */

/** 開いていれば「編集中」とみなす画面。export は editor の上に開くので、editor と同じ扱い。 */
export const EDITING_ROUTE_NAMES: readonly string[] = ["editor", "capture", "export"];

const MEASURE_LINK_RE = /^(?:swimhubtimer:\/\/|\/)?measure(?:[/?#]|$)/;

/** 計測の依頼の URL (またはそのパス) か。検証はしない (parseMeasureUrl がする)。 */
export function isMeasureLink(url: string | null | undefined): boolean {
  return !!url && MEASURE_LINK_RE.test(url);
}

interface NavState {
  routes?: readonly { name: string; state?: unknown }[];
}

/** ナビゲーションの状態のどこかに、編集中の画面があるか。入れ子の navigator も見る。 */
export function hasEditingRoute(state: unknown): boolean {
  const routes = (state as NavState | null | undefined)?.routes;
  if (!Array.isArray(routes)) return false;
  return routes.some(
    (route) => EDITING_ROUTE_NAMES.includes(route.name) || hasEditingRoute(route.state),
  );
}

export interface WarmMeasureLinkDeps {
  /** 今のナビゲーションの状態 (navigationRef.getRootState())。 */
  getRootState: () => unknown;
  isAuthenticated: () => boolean;
  /** 「編集中の動画を閉じて始めるか」を聞く。OK なら onConfirm を呼ぶ。 */
  confirmReplace: (onConfirm: () => void, onCancel: () => void) => void;
  /** スタックをホームまで戻す (編集画面・書き出し画面を閉じる)。 */
  dismissToHome: () => void;
  /** 閉じた編集の状態を消す。 */
  resetEditor: () => void;
  saveRequest: (request: MeasureRequest) => void;
}

/**
 * warm の依頼の URL を1件扱うハンドラを作る。確認のダイアログが出ている間に次の依頼が来たら、
 * ダイアログを重ねずに中身だけ最新に差し替える (OK で最新の依頼を始める)。
 */
export function createWarmMeasureLinkHandler(deps: WarmMeasureLinkDeps): (url: string) => void {
  let pending: MeasureRequest | null = null;
  // いま出している確認ダイアログの番号。古いダイアログの応答 (Android の onDismiss が
  // ボタンのあとに来る等) が、次のダイアログの状態を消さないように見分ける。
  let dialog = 0;
  let confirming = false;

  const start = (request: MeasureRequest, closeEditing: boolean) => {
    if (closeEditing) {
      deps.dismissToHome();
      deps.resetEditor();
    } else if (deps.isAuthenticated()) {
      deps.dismissToHome();
    }
    // 未ログインなら保存だけする。ログイン後に AuthGate がホームへ送る。
    deps.saveRequest(request);
  };

  return (url: string) => {
    const request = parseMeasureUrl(url);
    if (!request) return;

    if (confirming) {
      pending = request;
      return;
    }
    if (!hasEditingRoute(deps.getRootState())) {
      start(request, false);
      return;
    }

    pending = request;
    confirming = true;
    const id = ++dialog;
    const settle = (): MeasureRequest | null => {
      if (id !== dialog || !confirming) return null;
      confirming = false;
      const latest = pending;
      pending = null;
      return latest;
    };
    deps.confirmReplace(
      () => {
        const latest = settle();
        // ダイアログを出している間に編集画面が閉じられていても、閉じる処理は害がない。
        if (latest) start(latest, true);
      },
      () => {
        // 編集を続ける。依頼は捨てる (保存すると、今の編集の書き出しが別の依頼に送られる)。
        settle();
      },
    );
  };
}

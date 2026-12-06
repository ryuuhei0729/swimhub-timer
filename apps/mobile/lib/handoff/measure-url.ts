import { HANDOFF_RESULT_URL_PREFIX } from "./config";

export interface MeasureRequest {
  requestId: string;
  distance: number | null;
  returnUrl: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEASURE_PREFIX = "swimhubtimer://measure?";

/**
 * `swimhubtimer://measure?requestId=…&distance=…&returnUrl=…` を検証して取り出す。
 * returnUrl が `swimhub://timer-result/{requestId}` と完全一致しなければ要求ごと無視 (null)。
 * expo-linking の parse は使わない (純関数にしてテストできるようにする)。
 */
export function parseMeasureUrl(url: string): MeasureRequest | null {
  if (!url.startsWith(MEASURE_PREFIX)) return null;
  const query = url.slice(MEASURE_PREFIX.length).split("#")[0]!;
  const params = new Map<string, string>();
  for (const pair of query.split("&")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    try {
      params.set(
        decodeURIComponent(pair.slice(0, eq)),
        decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, " ")),
      );
    } catch {
      return null;
    }
  }

  const requestId = params.get("requestId");
  const returnUrl = params.get("returnUrl");
  if (!requestId || !UUID_RE.test(requestId)) return null;
  if (returnUrl !== `${HANDOFF_RESULT_URL_PREFIX}${requestId}`) return null;

  const distanceParam = params.get("distance");
  let distance: number | null = null;
  if (distanceParam !== undefined && distanceParam !== "") {
    if (!/^\d+(\.\d+)?$/.test(distanceParam)) return null;
    distance = Number(distanceParam);
    if (!Number.isFinite(distance) || distance <= 0) return null;
  }
  return { requestId, distance, returnUrl };
}

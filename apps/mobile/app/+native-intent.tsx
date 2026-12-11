import { isMeasureLink } from "../lib/handoff/measure-link";

/**
 * OS から届いた URL を expo-router が遷移に使う前に通るフック。
 *
 * 起動中 (warm) に届いた計測の依頼 (`swimhubtimer://measure`) は、ここで null を返して
 * expo-router に遷移させない。遷移させると編集中の画面の上にホームが積まれ、編集画面が
 * 2つ重なりうる。依頼は app/_layout.tsx の MeasureLinkHandler が、編集中なら確認してから扱う。
 * 起動時 (cold start) の依頼は編集中の画面が無いので、従来どおり /measure → ホームに任せる。
 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!initial && isMeasureLink(path)) return null;
  return path;
}

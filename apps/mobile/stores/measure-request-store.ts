import { useSyncExternalStore } from "react";
import type { MeasureRequest } from "../lib/handoff/measure-url";

/** SwimHub からの計測要求の有効期間 */
export const MEASURE_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

const KEY = "measure-request";

interface Stored {
  request: MeasureRequest;
  savedAt: number;
}

function getStorage() {
  try {
    const { createMMKV } = require("react-native-mmkv");
    return createMMKV({ id: "swimhub-timer-settings" });
  } catch {
    // Expo Go: no persistence
    return null;
  }
}
let _storage: ReturnType<typeof getStorage> | undefined;
function storage() {
  if (_storage === undefined) _storage = getStorage();
  return _storage;
}

// MMKV が使えないときはメモリだけに持つ
let memoryRaw: string | undefined;
const readRaw = (): string | undefined => (storage() ? storage().getString(KEY) : memoryRaw);

function removeRaw(): void {
  if (storage()) storage().remove(KEY);
  else memoryRaw = undefined;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// useSyncExternalStore は同じ状態なら同じ参照を返す必要があるので、読んだ文字列ごとに結果を覚える
let cachedRaw: string | undefined;
let cachedStored: Stored | null = null;

/** 保存されている要求。24 時間を過ぎていれば消して null。 */
export function getMeasureRequest(): MeasureRequest | null {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedStored = raw ? (JSON.parse(raw) as Stored) : null;
    } catch {
      cachedStored = null;
    }
  }
  if (!cachedStored) return null;
  if (Date.now() - cachedStored.savedAt > MEASURE_REQUEST_TTL_MS) {
    // 描画中に呼ばれうるので通知はしない
    removeRaw();
    return null;
  }
  return cachedStored.request;
}

/** 保存する。すでに要求があれば新しい方で上書きする。 */
export function saveMeasureRequest(request: MeasureRequest): void {
  const raw = JSON.stringify({ request, savedAt: Date.now() } satisfies Stored);
  if (storage()) storage().set(KEY, raw);
  else memoryRaw = raw;
  notify();
}

export function clearMeasureRequest(): void {
  removeRaw();
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMeasureRequest(): MeasureRequest | null {
  return useSyncExternalStore(subscribe, getMeasureRequest);
}

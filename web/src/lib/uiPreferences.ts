// Browser-only UI preferences stored in localStorage with the same keys and
// defaults the static UI settings page uses: autoLiveView (true),
// alertVideos (true), playbackRate (1) and weekStartsOn (Sunday = 0).
// Values are JSON encoded, and unreadable storage falls back to the default.

export const UI_PLAYBACK_RATES = [0.5, 1, 2, 4, 8, 16] as const;
export const UI_WEEKDAYS = ["Sunday", "Monday"] as const;
export type WeekStart = 0 | 1;

const KEYS = {
  autoLiveView: "autoLiveView",
  alertVideos: "alertVideos",
  playbackRate: "playbackRate",
  weekStartsOn: "weekStartsOn",
} as const;

export const UI_PREFERENCE_KEYS = KEYS;

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be blocked */
  }
}

function removeRaw(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage can be blocked */
  }
}

function storageKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null) keys.push(key);
    }
  } catch {
    /* storage can be blocked */
  }
  return keys;
}

function parseBool(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "boolean") return value;
  } catch {
    if (raw === "true") return true;
    if (raw === "false") return false;
  }
  return fallback;
}

function parseNumber(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "number" && Number.isFinite(value)) return value;
  } catch {
    const value = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(value)) return value;
  }
  return undefined;
}

export const readAutoLiveView = (): boolean => parseBool(readRaw(KEYS.autoLiveView), true);
export const readAlertVideos = (): boolean => parseBool(readRaw(KEYS.alertVideos), true);

export function readDefaultPlaybackRate(): number {
  const value = parseNumber(readRaw(KEYS.playbackRate));
  return value !== undefined && (UI_PLAYBACK_RATES as readonly number[]).includes(value) ? value : 1;
}

export function readWeekStartsOn(): WeekStart {
  const value = parseNumber(readRaw(KEYS.weekStartsOn));
  return value === 1 ? 1 : 0;
}

export const writeAutoLiveView = (value: boolean) => writeRaw(KEYS.autoLiveView, value);
export const writeAlertVideos = (value: boolean) => writeRaw(KEYS.alertVideos, value);
export const writeDefaultPlaybackRate = (value: number) => writeRaw(KEYS.playbackRate, value);
export const writeWeekStartsOn = (value: WeekStart) => writeRaw(KEYS.weekStartsOn, value);

// Best-effort removal of keys the static UI stores in the browser's shared
// IndexedDB database (idb-keyval's "keyval-store"), so clearing works on an
// origin that also hosted that UI before. Silently skipped when IndexedDB is
// unavailable.
function clearIndexedDb(matches: (key: string) => boolean): Promise<number> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(0);
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open("keyval-store");
    } catch {
      return resolve(0);
    }
    request.onerror = () => resolve(0);
    request.onupgradeneeded = () => {
      // Do not create the shared database just to clear it.
      request.transaction?.abort();
      resolve(0);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("keyval")) {
        db.close();
        resolve(0);
        return;
      }
      let count = 0;
      try {
        const tx = db.transaction("keyval", "readwrite");
        const store = tx.objectStore("keyval");
        const cursor = store.openCursor();
        cursor.onerror = () => {
          db.close();
          resolve(count);
        };
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) return;
          if (typeof current.key === "string" && matches(current.key)) {
            current.delete();
            count += 1;
          }
          current.continue();
        };
        tx.oncomplete = () => {
          db.close();
          resolve(count);
        };
        tx.onerror = () => {
          db.close();
          resolve(count);
        };
      } catch {
        db.close();
        resolve(count);
      }
    };
  });
}

const isLayoutKey = (key: string) => key.endsWith("-draggable-layout");
const isStreamingKey = (key: string) => key === "streaming-settings";

export async function clearStoredLayouts(): Promise<number> {
  let count = 0;
  for (const key of storageKeys()) {
    if (isLayoutKey(key)) {
      removeRaw(key);
      count += 1;
    }
  }
  count += await clearIndexedDb(isLayoutKey);
  return count;
}

export async function clearStreamingSettings(): Promise<number> {
  let count = 0;
  for (const key of storageKeys()) {
    if (isStreamingKey(key)) {
      removeRaw(key);
      count += 1;
    }
  }
  count += await clearIndexedDb(isStreamingKey);
  return count;
}

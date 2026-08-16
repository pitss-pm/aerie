// useSystemDetails polls the optional system endpoints. Each one is allowed to
// fail on its own (an older node or a node without the extended API), and the
// page shows what is missing honestly instead of failing as a whole.
import { api, redirectToLogin } from "../api";
import { usePolling } from "./usePolling";

export type NvrCameraStats = {
  camera_fps?: number;
  process_fps?: number;
  detection_fps?: number;
  skipped_fps?: number;
};

export type NvrStats = {
  service?: {
    uptime?: number;
    version?: string;
    last_updated?: number;
    storage?: Record<string, { total: number; used: number; free: number; mount_type: string }>;
  };
  cameras?: Record<string, NvrCameraStats>;
};

export type NvrCameraStorage = {
  usage: number; // MB
  bandwidth: number; // MB per hour
  usage_percent: number;
};

export type LogsAnswer = { lines: string[]; totalLines: number };

export type SystemDetails = {
  version?: string;
  versionError?: string;
  stats?: NvrStats;
  statsError?: string;
  history: NvrStats[];
  historyError?: string;
  recordingDays: string[];
  recordingDaysError?: string;
  storageByCamera?: Record<string, NvrCameraStorage>;
  storageByCameraError?: string;
  logs?: LogsAnswer;
  logsError?: string;
};

export const emptyDetails: SystemDetails = { history: [], recordingDays: [] };

type Settled<T> = { ok: true; value: T } | { ok: false; error: string };

function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
  );
}

// getText reads /api/version, which answers plain text rather than JSON.
async function getText(path: string): Promise<string> {
  const r = await fetch(path);
  if (r.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  const text = await r.text().catch(() => "");
  if (!r.ok) {
    let message = text;
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed?.message) message = parsed.message;
    } catch {
      // plain text error
    }
    throw new Error(message || r.statusText || `HTTP ${r.status}`);
  }
  return text;
}

const load = async (): Promise<SystemDetails> => {
  const [version, stats, history, days, storage, logs] = await Promise.all([
    settle(getText("/api/version")),
    settle(api<NvrStats>("/api/stats")),
    settle(api<NvrStats[]>("/api/stats/history")),
    settle(api<Record<string, boolean>>("/api/recordings/summary")),
    settle(api<Record<string, NvrCameraStorage>>("/api/recordings/storage")),
    settle(api<LogsAnswer>("/api/logs/aerie")),
  ]);
  const details: SystemDetails = { history: [], recordingDays: [] };
  if (version.ok) details.version = version.value.trim() || undefined;
  else details.versionError = version.error;
  if (stats.ok) details.stats = stats.value;
  else details.statsError = stats.error;
  if (history.ok) details.history = Array.isArray(history.value) ? history.value : [];
  else details.historyError = history.error;
  if (days.ok && days.value && typeof days.value === "object") {
    details.recordingDays = Object.keys(days.value)
      .filter((d) => days.value[d])
      .sort();
  } else if (days.ok) details.recordingDaysError = "Unexpected answer";
  else details.recordingDaysError = days.error;
  if (storage.ok && storage.value && typeof storage.value === "object") details.storageByCamera = storage.value;
  else if (storage.ok) details.storageByCameraError = "Unexpected answer";
  else details.storageByCameraError = storage.error;
  if (logs.ok && logs.value && Array.isArray(logs.value.lines)) details.logs = logs.value;
  else if (logs.ok) details.logsError = "Unexpected answer";
  else details.logsError = logs.error;
  return details;
};

export function useSystemDetails(every: number) {
  const { data, loading, reload } = usePolling(load, every);
  return { details: data ?? emptyDetails, loading, reload };
}

// useSystemDetails polls the optional system endpoints. Each one is allowed to
// fail on its own (an older node or a node without the extended API), and the
// page shows what is missing honestly instead of failing as a whole.
import { useCallback, useState } from "react";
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
  // False when the node answers 404 for the extended endpoints or serves
  // Aerie's own status shape at /api/stats instead of extended stats.
  statsApiAvailable?: boolean;
  statsError?: string;
};

export const STATS_API_OFF = "Not available – extended stats API is off on this node.";

export const emptyDetails: SystemDetails = { history: [], recordingDays: [] };

type Settled<T> = { ok: true; value: T } | { ok: false; error: string; status?: number };

function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (e: unknown) => {
      const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : undefined;
      return { ok: false as const, error: e instanceof Error ? e.message : String(e), status };
    },
  );
}

// getText reads /api/version, which answers plain text rather than JSON.
// Errors keep the HTTP status so a 404 can be told apart from a real failure.
async function getText(path: string): Promise<string> {
  const r = await fetch(path);
  if (r.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  const text = await r.text().catch(() => "");
  if (!r.ok) {
    let message = text.trim();
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed?.message) message = parsed.message;
    } catch {
      // plain text error
    }
    const error = new Error(message || r.statusText || `HTTP ${r.status}`) as Error & { status?: number };
    error.status = r.status;
    throw error;
  }
  return text;
}

function isNvrStats(value: unknown): value is NvrStats {
  if (!value || typeof value !== "object") return false;
  const service = (value as { service?: unknown }).service;
  return !!service && typeof service === "object";
}

// friendlyError keeps raw Go mux 404s out of the page.
function friendlyError(message: string): string {
  if (/^(404|not found|404 page not found)/i.test(message.trim())) return STATS_API_OFF;
  return message;
}

function isNotFound(version: Settled<string>): boolean {
  return !version.ok && (version.status === 404 || /^(404|404 page not found)/i.test(version.error.trim()));
}

const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const load = async (): Promise<SystemDetails> => {
  const details: SystemDetails = { history: [], recordingDays: [] };
  // Probe the version and stats first: on a standalone node the extended
  // endpoints are not registered and /api/stats serves Aerie's own shape.
  const [version, rawStats] = await Promise.all([
    settle(getText("/api/version")),
    settle(api<unknown>("/api/stats")),
  ]);
  const statsValid = rawStats.ok && isNvrStats(rawStats.value);
  const statsWrongShape = rawStats.ok && !isNvrStats(rawStats.value);
  if (isNotFound(version) || statsWrongShape) {
    details.statsApiAvailable = false;
    details.statsError = STATS_API_OFF;
    return details;
  }

  details.statsApiAvailable = true;
  if (version.ok) details.version = version.value.trim() || undefined;
  else details.versionError = friendlyError(version.error);
  if (statsValid) details.stats = rawStats.value as NvrStats;
  else if (!rawStats.ok) details.statsError = friendlyError(rawStats.error);
  else details.statsError = STATS_API_OFF;

  const tz = encodeURIComponent(browserTimezone());
  const [history, days, storage, logs] = await Promise.all([
    settle(api<NvrStats[]>("/api/stats/history")),
    settle(api<Record<string, boolean>>(`/api/recordings/summary?timezone=${tz}`)),
    settle(api<Record<string, NvrCameraStorage>>("/api/recordings/storage")),
    settle(api<LogsAnswer>("/api/logs/aerie")),
  ]);
  if (history.ok) details.history = Array.isArray(history.value) ? history.value : [];
  else details.historyError = friendlyError(history.error);
  if (days.ok && days.value && typeof days.value === "object") {
    details.recordingDays = Object.keys(days.value)
      .filter((d) => days.value[d])
      .sort();
  } else if (days.ok) details.recordingDaysError = "Unexpected answer";
  else details.recordingDaysError = friendlyError(days.error);
  if (storage.ok && storage.value && typeof storage.value === "object") details.storageByCamera = storage.value;
  else if (storage.ok) details.storageByCameraError = "Unexpected answer";
  else details.storageByCameraError = friendlyError(storage.error);
  if (logs.ok && logs.value && Array.isArray(logs.value.lines)) details.logs = logs.value;
  else if (logs.ok) details.logsError = "Unexpected answer";
  else details.logsError = friendlyError(logs.error);
  return details;
};

export function useSystemDetails(every: number) {
  const [pending, setPending] = useState(0);
  const loadWithPending = useCallback(async () => {
    setPending((n) => n + 1);
    try {
      return await load();
    } finally {
      setPending((n) => n - 1);
    }
  }, []);
  const { data, loading, reload } = usePolling(loadWithPending, every);
  return { details: data ?? emptyDetails, loading, refreshing: pending > 0, reload };
}

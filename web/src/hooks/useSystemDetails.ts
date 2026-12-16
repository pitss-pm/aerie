// useSystemDetails polls the optional system endpoints. Each one is allowed to
// fail on its own (for example a node without the extended API), and the
// page shows what is missing honestly instead of failing as a whole. Requests
// carry a timeout so one hung endpoint cannot keep the rest of the page
// waiting: every answer is published as soon as it settles.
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
  statsApiError?: string;
};

export const STATS_API_OFF = "Not available – extended stats API is off on this node.";

export const emptyDetails: SystemDetails = { history: [], recordingDays: [] };

// How long a single optional request may take before it is aborted and shown
// as timed out on its own.
export const DETAILS_TIMEOUT_MS = 6000;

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

function timeoutText(ms: number): string {
  return ms >= 1000 ? `Timed out after ${Number((ms / 1000).toFixed(1))}s` : `Timed out after ${ms}ms`;
}

// request runs one fetch with an AbortController and a deadline. The promise
// settles at the deadline even if the transport ignores the abort signal, so
// a hung endpoint cannot hold up the others.
function request<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<Settled<T>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Settled<T>>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, error: timeoutText(timeoutMs) });
    }, timeoutMs);
  });
  let pending: Promise<Settled<T>>;
  try {
    pending = settle(run(controller.signal));
  } catch (e) {
    pending = settle(Promise.reject(e));
  }
  return Promise.race([pending, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

// getText reads /api/version, which answers plain text rather than JSON.
// Errors keep the HTTP status so a 404 can be told apart from a real failure.
async function getText(path: string, signal?: AbortSignal): Promise<string> {
  const r = await fetch(path, signal ? { signal } : undefined);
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

// DetailsPatch is a partial update emitted as each endpoint settles, so the
// page can show the version, history, days, storage and logs that already
// answered while another endpoint is still in flight. Undefined values clear a
// previous error or stale value.
export type DetailsPatch = Partial<SystemDetails>;

export type DetailsOptions = {
  timeoutMs?: number;
  onUpdate?: (patch: DetailsPatch) => void;
};

export async function loadDetails(options: DetailsOptions = {}): Promise<SystemDetails> {
  const timeoutMs = options.timeoutMs ?? DETAILS_TIMEOUT_MS;
  const emit = options.onUpdate;
  const details: SystemDetails = { history: [], recordingDays: [] };

  // Probe the version and stats first: on a standalone node the extended
  // endpoints are not registered and /api/stats serves Aerie's own shape.
  const [version, rawStats] = await Promise.all([
    request((signal) => getText("/api/version", signal), timeoutMs),
    request((signal) => api<unknown>("/api/stats", { signal }), timeoutMs),
  ]);
  const statsValid = rawStats.ok && isNvrStats(rawStats.value);
  const statsWrongShape = rawStats.ok && !isNvrStats(rawStats.value);
  if (isNotFound(version) || statsWrongShape) {
    details.statsApiAvailable = false;
    details.statsApiError = STATS_API_OFF;
    emit?.({
      statsApiAvailable: false,
      statsApiError: STATS_API_OFF,
      version: undefined,
      versionError: undefined,
      stats: undefined,
      statsError: undefined,
      history: [],
      historyError: undefined,
      recordingDays: [],
      recordingDaysError: undefined,
      storageByCamera: undefined,
      storageByCameraError: undefined,
      logs: undefined,
      logsError: undefined,
    });
    return details;
  }

  details.statsApiAvailable = true;
  if (version.ok) details.version = version.value.trim() || undefined;
  else details.versionError = friendlyError(version.error);
  if (statsValid) details.stats = rawStats.value as NvrStats;
  else if (!rawStats.ok) details.statsError = friendlyError(rawStats.error);
  else details.statsError = STATS_API_OFF;
  emit?.({
    statsApiAvailable: true,
    statsApiError: undefined,
    version: details.version,
    versionError: details.versionError,
    stats: details.stats,
    statsError: details.statsError,
  });

  const tz = encodeURIComponent(browserTimezone());
  // All four optional endpoints run together and each one publishes its own
  // answer (or error/timeout) as soon as it settles.
  const jobs = [
    request((signal) => api<NvrStats[]>("/api/stats/history", { signal }), timeoutMs).then((history) => {
      if (history.ok) {
        details.history = Array.isArray(history.value) ? history.value : [];
        details.historyError = undefined;
      } else {
        details.historyError = friendlyError(history.error);
      }
      emit?.({ history: details.history, historyError: details.historyError });
    }),
    request((signal) => api<Record<string, boolean>>(`/api/recordings/summary?timezone=${tz}`, { signal }), timeoutMs).then(
      (days) => {
        if (days.ok && days.value && typeof days.value === "object") {
          details.recordingDays = Object.keys(days.value)
            .filter((d) => days.value[d])
            .sort();
          details.recordingDaysError = undefined;
        } else if (days.ok) {
          details.recordingDaysError = "Unexpected answer";
        } else {
          details.recordingDaysError = friendlyError(days.error);
        }
        emit?.({ recordingDays: details.recordingDays, recordingDaysError: details.recordingDaysError });
      },
    ),
    request((signal) => api<Record<string, NvrCameraStorage>>("/api/recordings/storage", { signal }), timeoutMs).then(
      (storage) => {
        if (storage.ok && storage.value && typeof storage.value === "object") {
          details.storageByCamera = storage.value;
          details.storageByCameraError = undefined;
        } else if (storage.ok) {
          details.storageByCameraError = "Unexpected answer";
        } else {
          details.storageByCameraError = friendlyError(storage.error);
        }
        emit?.({ storageByCamera: details.storageByCamera, storageByCameraError: details.storageByCameraError });
      },
    ),
    request((signal) => api<LogsAnswer>("/api/logs/aerie", { signal }), timeoutMs).then((logs) => {
      if (logs.ok && logs.value && Array.isArray(logs.value.lines)) {
        details.logs = logs.value;
        details.logsError = undefined;
      } else if (logs.ok) {
        details.logsError = "Unexpected answer";
      } else {
        details.logsError = friendlyError(logs.error);
      }
      emit?.({ logs: details.logs, logsError: details.logsError });
    }),
  ];
  await Promise.all(jobs);
  return details;
}

export function useSystemDetails(every: number, timeoutMs: number = DETAILS_TIMEOUT_MS) {
  const [shown, setShown] = useState<SystemDetails>(emptyDetails);
  const [pending, setPending] = useState(0);
  const loadWithPending = useCallback(async () => {
    setPending((n) => n + 1);
    try {
      return await loadDetails({
        timeoutMs,
        onUpdate: (patch) => setShown((prev) => ({ ...prev, ...patch })),
      });
    } finally {
      setPending((n) => n - 1);
    }
  }, [timeoutMs]);
  // Serial polling: the next poll is scheduled only after this one settles.
  const { loading, reload } = usePolling(loadWithPending, every, { serial: true });
  return { details: shown, loading, refreshing: pending > 0, reload };
}

// Data hooks for the Faces page: the library list, one person's live cameras
// and recordings, the enroll/rename/delete writes and the /api/config ui
// preferences used for clock and date formatting.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { uiFromConfig, type UiConfig } from "../events/format";
import { normaliseDetail, normalisePerson } from "./model";
import type { FaceDetail, PersonSummary } from "./types";

const JSON_HEADERS = { "Content-Type": "application/json" };

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

export async function fetchFaces(): Promise<PersonSummary[]> {
  const data = await api<{ people?: unknown } | null>("/api/aerie/faces");
  const list = Array.isArray(data?.people) ? data.people : [];
  return list
    .map(normalisePerson)
    .filter((person) => person.id !== "");
}

export async function fetchFaceDetail(id: string): Promise<FaceDetail> {
  const data = await api<unknown>(`/api/aerie/faces/${encodeURIComponent(id)}`);
  return normaliseDetail(data);
}

export async function enrollPerson(input: { name: string; image?: string }): Promise<void> {
  const body: { name: string; image?: string } = { name: input.name };
  if (input.image) body.image = input.image;
  await api("/api/aerie/faces", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export async function renamePerson(id: string, name: string): Promise<void> {
  await api(`/api/aerie/faces/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ name }),
  });
}

export async function deletePerson(id: string): Promise<void> {
  await api(`/api/aerie/faces/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export type FaceLibraryQuery = {
  data?: PersonSummary[];
  error?: string;
  loading: boolean;
  reloading: boolean;
  reload: () => Promise<PersonSummary[] | undefined>;
};

// useFaceLibrary loads GET /api/aerie/faces once (and on demand). `enabled`
// is false while a person is open so a deep link only reads the detail.
export function useFaceLibrary(enabled = true): FaceLibraryQuery {
  const [data, setData] = useState<PersonSummary[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(enabled);
  const [reloading, setReloading] = useState(false);
  const alive = useRef(true);
  const seq = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async (): Promise<PersonSummary[] | undefined> => {
    if (!enabled) return undefined;
    const id = ++seq.current;
    setReloading(true);
    try {
      const people = await fetchFaces();
      if (alive.current && id === seq.current) {
        setData(people);
        setError(undefined);
      }
      return people;
    } catch (err) {
      if (alive.current && id === seq.current) {
        setError(messageOf(err, "The faces API did not answer."));
      }
      return undefined;
    } finally {
      if (alive.current && id === seq.current) {
        setLoading(false);
        setReloading(false);
      }
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      seq.current++;
      setLoading(false);
      setReloading(false);
      return;
    }
    setLoading(true);
    void reload();
  }, [enabled, reload]);

  const loadingNow = enabled && (loading || (data === undefined && !error));
  return { data: enabled ? data : undefined, error: enabled ? error : undefined, loading: loadingNow, reloading, reload };
}

export type FaceDetailQuery = {
  data?: FaceDetail;
  error?: string;
  loading: boolean;
  reloading: boolean;
  reload: () => void;
};

// useFaceDetail loads GET /api/aerie/faces/{id} whenever the selected person
// changes and keeps the last answer while a manual retry is in flight.
export function useFaceDetail(id?: string): FaceDetailQuery {
  const [state, setState] = useState<{ id?: string; data?: FaceDetail; error?: string }>({ id });
  const [reloading, setReloading] = useState(false);
  const alive = useRef(true);
  const seq = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (target: string, manual: boolean) => {
    const req = ++seq.current;
    if (manual) setReloading(true);
    try {
      const detail = await fetchFaceDetail(target);
      if (alive.current && req === seq.current) setState({ id: target, data: detail });
    } catch (err) {
      if (alive.current && req === seq.current) {
        setState({ id: target, error: messageOf(err, "The person could not be read.") });
      }
    } finally {
      if (alive.current && req === seq.current) setReloading(false);
    }
  }, []);

  useEffect(() => {
    if (!id) {
      seq.current++;
      setState({ id: undefined });
      setReloading(false);
      return;
    }
    setState({ id });
    setReloading(false);
    void load(id, false);
  }, [id, load]);

  const reload = useCallback(() => {
    if (id) void load(id, true);
  }, [id, load]);

  const current = state.id === id ? state : { id };
  return {
    data: current.data,
    error: current.error,
    loading: !!id && current.data === undefined && current.error === undefined,
    reloading,
    reload,
  };
}

// useUiConfig reads the display preferences from /api/config; a missing or
// failing endpoint keeps browser defaults.
export function useUiConfig(): UiConfig {
  const [ui, setUi] = useState<UiConfig>({});
  useEffect(() => {
    let alive = true;
    api<unknown>("/api/config")
      .then((config) => {
        if (alive) setUi(uiFromConfig(config));
      })
      .catch(() => {
        // Display preferences are optional.
      });
    return () => {
      alive = false;
    };
  }, []);
  return ui;
}

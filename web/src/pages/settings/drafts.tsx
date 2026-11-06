// Shared drafts for the fields that drive "What these settings add up to":
// file size and recording length/hot window. Lifting them to the Settings
// page keeps the summary live on Storage, Memory and Features and keeps what
// was typed when switching tabs. Rendered on its own (unit tests), each hook
// falls back to local state.

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { MB } from "./format";
import type { SettingsData } from "./types";

export type FilesDraft = { minSize: number | null; maxWait: number | null };
export type RecDraft = { segment: number | null; hot: number | null };

export const filesDraftFrom = (settings: SettingsData): FilesDraft => ({
  minSize: settings.files.min_size ? Math.round(settings.files.min_size / MB) : null,
  maxWait: Math.round(settings.files.max_wait),
});

export const recDraftFrom = (settings: SettingsData): RecDraft => ({
  segment: Math.round(settings.recording.segment),
  hot: Math.round(settings.recording.hot_window),
});

type Drafts = {
  files: FilesDraft;
  setFiles: Dispatch<SetStateAction<FilesDraft>>;
  rec: RecDraft;
  setRec: Dispatch<SetStateAction<RecDraft>>;
};

const DraftsContext = createContext<Drafts | null>(null);

// SettingsDraftsProvider shares one set of drafts across the Settings page.
// Nested providers (a tab component rendered on its own in a unit test) reuse
// the surrounding drafts instead of creating a second copy.
export function SettingsDraftsProvider({
  settings,
  children,
}: {
  settings?: SettingsData;
  children: ReactNode;
}) {
  const parent = useContext(DraftsContext);
  if (parent) return <>{children}</>;
  return <LocalDraftsProvider settings={settings}>{children}</LocalDraftsProvider>;
}

function LocalDraftsProvider({
  settings,
  children,
}: {
  settings?: SettingsData;
  children: ReactNode;
}) {
  const [files, setFiles] = useState<FilesDraft>(() =>
    settings ? filesDraftFrom(settings) : { minSize: null, maxWait: null },
  );
  const [rec, setRec] = useState<RecDraft>(() =>
    settings ? recDraftFrom(settings) : { segment: null, hot: null },
  );

  // Reset the files/recording drafts only when the saved values actually
  // changed, not whenever a reload replaces the settings object identities.
  const filesSnapshot = settings ? JSON.stringify(filesDraftFrom(settings)) : null;
  const recSnapshot = settings ? JSON.stringify(recDraftFrom(settings)) : null;
  const lastFiles = useRef(filesSnapshot);
  const lastRec = useRef(recSnapshot);
  useEffect(() => {
    if (!settings || filesSnapshot === lastFiles.current) return;
    lastFiles.current = filesSnapshot;
    setFiles(filesDraftFrom(settings));
  }, [settings, filesSnapshot]);
  useEffect(() => {
    if (!settings || recSnapshot === lastRec.current) return;
    lastRec.current = recSnapshot;
    setRec(recDraftFrom(settings));
  }, [settings, recSnapshot]);

  return <DraftsContext.Provider value={{ files, setFiles, rec, setRec }}>{children}</DraftsContext.Provider>;
}

export function useFilesDraft(settings: SettingsData): [FilesDraft, Dispatch<SetStateAction<FilesDraft>>] {
  const ctx = useContext(DraftsContext);
  const [local, setLocal] = useState<FilesDraft>(() => filesDraftFrom(settings));
  const savedSnapshot = JSON.stringify(filesDraftFrom(settings));
  const lastSaved = useRef(savedSnapshot);
  useEffect(() => {
    if (ctx || savedSnapshot === lastSaved.current) return;
    lastSaved.current = savedSnapshot;
    setLocal(filesDraftFrom(settings));
  }, [ctx, savedSnapshot, settings]);
  return ctx ? [ctx.files, ctx.setFiles] : [local, setLocal];
}

export function useRecDraft(settings: SettingsData): [RecDraft, Dispatch<SetStateAction<RecDraft>>] {
  const ctx = useContext(DraftsContext);
  const [local, setLocal] = useState<RecDraft>(() => recDraftFrom(settings));
  const savedSnapshot = JSON.stringify(recDraftFrom(settings));
  const lastSaved = useRef(savedSnapshot);
  useEffect(() => {
    if (ctx || savedSnapshot === lastSaved.current) return;
    lastSaved.current = savedSnapshot;
    setLocal(recDraftFrom(settings));
  }, [ctx, savedSnapshot, settings]);
  return ctx ? [ctx.rec, ctx.setRec] : [local, setLocal];
}

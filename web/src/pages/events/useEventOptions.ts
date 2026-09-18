// Filter choices for the Events page: cameras, labels, zones, camera groups
// and sub-labels seen in the loaded events, plus the node's full lists read
// the first time a filter list is opened (or right away for a deep link).

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import type { Camera } from "../../types";
import type { EventRow } from "./useEvents";

export type FilterOptions = {
  cameras: string[];
  labels: string[];
  zones: string[];
  subLabels: string[];
  groups: string[];
};

const NONE: FilterOptions = { cameras: [], labels: [], zones: [], subLabels: [], groups: [] };

function mergeInto(prev: string[], add: Iterable<string>): string[] {
  const set = new Set(prev);
  let changed = false;
  for (const v of add) {
    if (!v || set.has(v)) continue;
    set.add(v);
    changed = true;
  }
  if (!changed) return prev;
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

export function mergeOptions(a: FilterOptions, b: FilterOptions): FilterOptions {
  return {
    cameras: mergeInto(a.cameras, b.cameras),
    labels: mergeInto(a.labels, b.labels),
    zones: mergeInto(a.zones, b.zones),
    subLabels: mergeInto(a.subLabels, b.subLabels),
    groups: mergeInto(a.groups, b.groups),
  };
}

export function optionsFromEvents(events: EventRow[]): FilterOptions {
  let cameras: string[] = [];
  let labels: string[] = [];
  let zones: string[] = [];
  let subLabels: string[] = [];
  for (const e of events) {
    if (e.camera) cameras = mergeInto(cameras, [e.camera]);
    if (e.label) labels = mergeInto(labels, [e.label]);
    if (e.sub_label) subLabels = mergeInto(subLabels, [e.sub_label]);
    zones = mergeInto(zones, [...(e.zones ?? []), ...(e.entered_zones ?? [])]);
  }
  return { cameras, labels, zones, subLabels, groups: [] };
}

// groupsFromConfig reads camera_groups from /api/config, ordered as the
// config asks (order, then name).
export function groupsFromConfig(config: unknown): string[] {
  const groups = (config as { camera_groups?: Record<string, unknown> } | null | undefined)?.camera_groups;
  if (!groups || typeof groups !== "object") return [];
  const entries: { name: string; order: number }[] = [];
  for (const [name, raw] of Object.entries(groups)) {
    const g = raw as { cameras?: unknown; order?: unknown } | null;
    const cameras = Array.isArray(g?.cameras) ? g.cameras : [];
    if (cameras.length === 0) continue;
    entries.push({ name, order: typeof g?.order === "number" ? g.order : Number.MAX_SAFE_INTEGER });
  }
  entries.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return entries.map((e) => e.name);
}

function sameOptions(a: FilterOptions, b: FilterOptions): boolean {
  return (
    a.cameras === b.cameras &&
    a.labels === b.labels &&
    a.zones === b.zones &&
    a.subLabels === b.subLabels &&
    a.groups === b.groups
  );
}

type ConfigShape = {
  cameras?: Record<string, { zones?: Record<string, unknown> } | null> | null;
  camera_groups?: Record<string, unknown> | null;
} | null;

export function useEventOptions(events: EventRow[] | undefined, options: { eager?: boolean } = {}) {
  const [known, setKnown] = useState<FilterOptions>(NONE);
  const [extras, setExtras] = useState<FilterOptions>(NONE);
  const asked = useRef(false);
  const alive = useRef(true);
  const eager = !!options.eager;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Keep every camera and label seen so far, so a chosen filter stays in its
  // list even when the filtered events no longer include it.
  useEffect(() => {
    if (!events || events.length === 0) return;
    const found = optionsFromEvents(events);
    setKnown((prev) => {
      const next = mergeOptions(prev, found);
      return sameOptions(prev, next) ? prev : next;
    });
  }, [events]);

  const loadExtras = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    Promise.allSettled([
      api<Camera[] | null>("/api/cameras"),
      api<string[] | null>("/api/labels"),
      api<ConfigShape>("/api/config"),
      api<string[] | null>("/api/sub_labels"),
    ]).then(([cameras, labels, config, subLabels]) => {
      if (!alive.current) return;
      const zoneNames: string[] = [];
      let groups: string[] = [];
      if (config.status === "fulfilled") {
        for (const cam of Object.values(config.value?.cameras ?? {})) {
          zoneNames.push(...Object.keys(cam?.zones ?? {}));
        }
        groups = groupsFromConfig(config.value);
      }
      setExtras({
        cameras: mergeInto([], cameras.status === "fulfilled" ? (cameras.value ?? []).map((c) => c.name) : []),
        labels: mergeInto([], labels.status === "fulfilled" ? labels.value ?? [] : []),
        zones: mergeInto([], zoneNames),
        subLabels: mergeInto([], subLabels.status === "fulfilled" ? subLabels.value ?? [] : []),
        groups,
      });
    });
  }, []);

  // Deep links and active filters get their full choices without waiting for
  // a dropdown to be opened.
  useEffect(() => {
    if (eager) loadExtras();
  }, [eager, loadExtras]);

  return { options: mergeOptions(known, extras), loadExtras };
}

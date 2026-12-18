// Pure helpers for the Faces page: normalising API answers, library search
// and stats, file reading/validation and links into other pages. Everything
// here is side-effect free except reading a chosen file, so the page logic is
// easy to test.
import { dateOf, dateTimeOf, lasted, playbackLink, timeAgo, timeOf, type UiConfig } from "../events/format";
import { prettyCameraName } from "../../lib/live";
import type { FaceDetail, FaceLive, FaceRecording, PersonSummary } from "./types";

export const FACE_IMAGE_TYPES = ["image/jpeg", "image/png"];
export const FACE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const FACE_NAME_MAX = 80;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function strList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const v = text(item);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

function optionalText(value: unknown): string | undefined {
  const v = text(value);
  return v || undefined;
}

// normalisePerson fills safe defaults so a partial answer never crashes a card.
export function normalisePerson(raw: unknown): PersonSummary {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = text(r.name);
  return {
    id: text(r.id),
    name,
    known: r.known === true && name !== "",
    face_count: Math.max(0, Math.round(num(r.face_count))),
    event_count: Math.max(0, Math.round(num(r.event_count))),
    first_seen: num(r.first_seen),
    last_seen: num(r.last_seen),
    cameras: strList(r.cameras),
    thumbnail_url: optionalText(r.thumbnail_url),
  };
}

function normaliseLive(raw: unknown): FaceLive | undefined {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const camera = text(r.camera);
  if (!camera) return undefined;
  return {
    camera,
    last_seen: num(r.last_seen),
    event_id: text(r.event_id),
    thumbnail_url: optionalText(r.thumbnail_url),
  };
}

function normaliseRecording(raw: unknown): FaceRecording | undefined {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const eventId = text(r.event_id);
  const camera = text(r.camera);
  if (!eventId && !camera) return undefined;
  const end = r.end_time;
  return {
    event_id: eventId,
    camera,
    start_time: num(r.start_time),
    end_time: typeof end === "number" && Number.isFinite(end) ? end : null,
    score: num(r.score),
    label: text(r.label),
    thumbnail_url: optionalText(r.thumbnail_url),
    snapshot_url: optionalText(r.snapshot_url),
    clip_url: optionalText(r.clip_url),
    vod_url: optionalText(r.vod_url),
  };
}

// normaliseDetail reads GET /api/aerie/faces/{id}, dropping malformed entries
// instead of rendering blank cards, and sorts recordings newest first.
export function normaliseDetail(raw: unknown): FaceDetail {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const liveRaw = Array.isArray(r.live) ? r.live : [];
  const recRaw = Array.isArray(r.recordings) ? r.recordings : [];
  const live = liveRaw.map(normaliseLive).filter((v): v is FaceLive => !!v);
  const recordings = recRaw.map(normaliseRecording).filter((v): v is FaceRecording => !!v);
  return {
    person: normalisePerson(r.person),
    live,
    recordings: sortRecordingsNewestFirst(recordings),
  };
}

// faceIsUnknown marks a cluster unknown unless it has a real name and the API
// says it is known.
export function faceIsUnknown(person: { name?: string | null; known?: boolean }): boolean {
  return !(person?.known === true && text(person?.name) !== "");
}

export function faceDisplayName(person: { name?: string | null }): string {
  return text(person?.name) || "Unknown";
}

export function faceThumbUrl(person: { id: string; thumbnail_url?: string }): string {
  return optionalText(person.thumbnail_url) || `/api/aerie/faces/${encodeURIComponent(person.id)}/thumbnail.jpg`;
}

export function cameraName(camera: string): string {
  return prettyCameraName(camera) || camera;
}

// faceDateText formats a unix-second sighting time; zero or missing reads "—".
export function faceDateText(seconds: number, ui: UiConfig = {}): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  return dateOf(seconds, ui);
}

export function faceWhenText(seconds: number, ui: UiConfig = {}): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  return dateTimeOf(seconds, ui);
}

export function faceTimeText(seconds: number, ui: UiConfig = {}): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  return timeOf(seconds, ui);
}

// faceSeenAgo is a short relative time such as "5m ago" or "just now".
export function faceSeenAgo(seconds: number, nowMs = Date.now(), ui: UiConfig = {}): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "never";
  return timeAgo(seconds, nowMs / 1000, ui);
}

export function formatScore(score: number): string {
  if (typeof score !== "number" || !Number.isFinite(score)) return "—";
  const clamped = Math.max(0, Math.min(1, score));
  return `${Math.round(clamped * 100)}%`;
}

export function libraryStats(people: PersonSummary[]): { known: number; unknown: number; faces: number; events: number } {
  let known = 0;
  let unknown = 0;
  let faces = 0;
  let events = 0;
  for (const person of people) {
    if (faceIsUnknown(person)) unknown++;
    else known++;
    faces += Math.max(0, person.face_count || 0);
    events += Math.max(0, person.event_count || 0);
  }
  return { known, unknown, faces, events };
}

function matchesCamera(camera: string, query: string): boolean {
  const raw = camera.toLowerCase();
  const pretty = cameraName(camera).toLowerCase();
  return raw.includes(query) || pretty.includes(query);
}

// filterPeople searches by person name (unknown clusters match "unknown") or
// by any camera they were seen on, raw key or pretty name.
export function filterPeople(people: PersonSummary[], rawQuery: string): PersonSummary[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return people;
  return people.filter((person) => {
    const name = faceDisplayName(person).toLowerCase();
    const unknown = faceIsUnknown(person);
    if (name.includes(query)) return true;
    if (unknown && "unknown".includes(query)) return true;
    return person.cameras.some((camera) => matchesCamera(camera, query));
  });
}

export function sortRecordingsNewestFirst(recordings: FaceRecording[]): FaceRecording[] {
  return recordings
    .map((recording, index) => ({ recording, index }))
    .sort((a, b) => b.recording.start_time - a.recording.start_time || a.index - b.index)
    .map((entry) => entry.recording);
}

export function recordingDuration(recording: Pick<FaceRecording, "start_time" | "end_time">): string {
  if (recording.end_time === null || recording.end_time === undefined) return "ongoing";
  const seconds = recording.end_time - recording.start_time;
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  return lasted(seconds);
}

// facePlaybackLink opens Playback on the recording's camera and day at the
// recording start (with the same 4 second lead-in Events uses).
export function facePlaybackLink(recording: Pick<FaceRecording, "camera" | "start_time">, ui: UiConfig = {}): string {
  return playbackLink({ camera: recording.camera, start_time: recording.start_time }, ui);
}

export function faceEventsLink(eventId: string): string {
  return `/events?event=${encodeURIComponent(eventId)}`;
}

export function faceLiveLink(camera: string): string {
  return `/?camera=${encodeURIComponent(camera)}`;
}

export function openPersonLink(personId: string): string {
  return `/faces?person=${encodeURIComponent(personId)}`;
}

export function validatePersonName(name: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name.";
  if (trimmed.length > FACE_NAME_MAX) return `Keep the name under ${FACE_NAME_MAX} characters.`;
  return undefined;
}

// validateFaceImage accepts JPEG and PNG photos up to 8 MB.
export function validateFaceImage(file: { name?: string; type?: string; size?: number }): string | undefined {
  const type = (file.type ?? "").toLowerCase();
  const name = (file.name ?? "").toLowerCase();
  const okType =
    type === "image/jpeg" || type === "image/png" || (type === "" && /\.(jpe?g|png)$/.test(name));
  if (!okType) return "Choose a JPEG or PNG image.";
  if (typeof file.size === "number" && file.size > FACE_IMAGE_MAX_BYTES) return "The photo must be 8 MB or smaller.";
  if (typeof file.size === "number" && file.size <= 0) return "The photo is empty. Choose another image.";
  return undefined;
}

// readFileAsDataUrl reads a chosen photo into a data URL for the JSON enroll
// request.
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.startsWith("data:")) resolve(reader.result);
      else reject(new Error("The photo could not be read."));
    };
    reader.onerror = () => reject(new Error("The photo could not be read."));
    reader.readAsDataURL(file);
  });
}

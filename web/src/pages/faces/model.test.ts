import { describe, expect, it } from "vitest";
import {
  FACE_IMAGE_MAX_BYTES,
  faceDateText,
  faceDisplayName,
  faceEventsLink,
  faceIsUnknown,
  faceLiveLink,
  facePlaybackLink,
  faceSeenAgo,
  faceThumbUrl,
  faceTimeText,
  faceWhenText,
  filterPeople,
  formatScore,
  libraryStats,
  normaliseDetail,
  normalisePerson,
  openPersonLink,
  readFileAsDataUrl,
  recordingDuration,
  sortRecordingsNewestFirst,
  validateFaceImage,
  validatePersonName,
} from "./model";
import type { FaceRecording, PersonSummary } from "./types";

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const SEC = NOW / 1000;

const alex: PersonSummary = {
  id: "p1",
  name: "Alex",
  known: true,
  face_count: 12,
  event_count: 5,
  first_seen: SEC - 86400 * 3,
  last_seen: SEC - 300,
  cameras: ["front_yard", "drive"],
  thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg",
};

const unknown: PersonSummary = {
  id: "c1",
  name: "",
  known: false,
  face_count: 2,
  event_count: 1,
  first_seen: SEC - 7200,
  last_seen: SEC - 30,
  cameras: ["front_yard"],
  thumbnail_url: "",
};

describe("face library helpers", () => {
  it("normalises people and face details with safe defaults", () => {
    expect(normalisePerson(alex)).toEqual(alex);
    expect(normalisePerson({ id: " p2 ", name: "  Sam ", known: true, face_count: 2.4, cameras: ["front_yard", "front_yard", ""] })).toEqual({
      id: "p2",
      name: "Sam",
      known: true,
      face_count: 2,
      event_count: 0,
      first_seen: 0,
      last_seen: 0,
      cameras: ["front_yard"],
      thumbnail_url: undefined,
    });
    // A name is required for known to be true.
    expect(normalisePerson({ id: "p3", name: "  ", known: true }).known).toBe(false);
    expect(normalisePerson(null)).toMatchObject({ id: "", name: "", known: false, face_count: 0, cameras: [] });

    const detail = normaliseDetail({
      person: alex,
      live: [{ camera: "front_yard", last_seen: SEC - 30, event_id: "e1", thumbnail_url: "" }, { camera: "" }, null],
      recordings: [
        { event_id: "old", camera: "drive", start_time: SEC - 1000, end_time: SEC - 940, score: 0.8, label: "person" },
        { event_id: "new", camera: "front_yard", start_time: SEC - 100, end_time: undefined, score: 0.9, label: "person", clip_url: "/clip.mp4" },
        { camera: "" },
      ],
    });
    expect(detail.person).toEqual(alex);
    expect(detail.live).toEqual([{ camera: "front_yard", last_seen: SEC - 30, event_id: "e1", thumbnail_url: undefined }]);
    expect(detail.recordings.map((r) => r.event_id)).toEqual(["new", "old"]);
    expect(detail.recordings[0].end_time).toBeNull();
    expect(detail.recordings[1].end_time).toBe(SEC - 940);
    expect(normaliseDetail(null)).toEqual({
      person: normalisePerson(null),
      live: [],
      recordings: [],
    });
  });

  it("names people, resolves thumbnails and computes library stats", () => {
    expect(faceDisplayName(alex)).toBe("Alex");
    expect(faceDisplayName(unknown)).toBe("Unknown");
    expect(faceIsUnknown(alex)).toBe(false);
    expect(faceIsUnknown(unknown)).toBe(true);
    expect(faceIsUnknown({ name: "Sam", known: false })).toBe(true);
    expect(faceThumbUrl(alex)).toBe("/api/aerie/faces/p1/thumbnail.jpg");
    expect(faceThumbUrl({ id: "c 1" })).toBe("/api/aerie/faces/c%201/thumbnail.jpg");
    expect(libraryStats([alex, unknown, { ...alex, id: "p9", name: "Jo", face_count: 1, event_count: 2 }])).toEqual({
      known: 2,
      unknown: 1,
      faces: 15,
      events: 8,
    });
    expect(libraryStats([])).toEqual({ known: 0, unknown: 0, faces: 0, events: 0 });
  });

  it("filters by name, unknown clusters and camera names", () => {
    const people = [alex, unknown];
    expect(filterPeople(people, "").map((p) => p.id)).toEqual(["p1", "c1"]);
    expect(filterPeople(people, "  ").map((p) => p.id)).toEqual(["p1", "c1"]);
    expect(filterPeople(people, "alex").map((p) => p.id)).toEqual(["p1"]);
    expect(filterPeople(people, "unknown").map((p) => p.id)).toEqual(["c1"]);
    expect(filterPeople(people, "drive").map((p) => p.id)).toEqual(["p1"]);
    expect(filterPeople(people, "front yard").map((p) => p.id)).toEqual(["p1", "c1"]);
    expect(filterPeople(people, "front_yard").map((p) => p.id)).toEqual(["p1", "c1"]);
    expect(filterPeople(people, "garage")).toEqual([]);
  });

  it("sorts recordings newest first and formats durations, scores and times", () => {
    const recs: FaceRecording[] = [
      { event_id: "old", camera: "drive", start_time: 100, end_time: 142, score: 0.91, label: "person" },
      { event_id: "new", camera: "front_yard", start_time: 300, end_time: null, score: 0.87, label: "person" },
      { event_id: "mid", camera: "front_yard", start_time: 200, end_time: 200, score: 0.5, label: "" },
    ];
    expect(sortRecordingsNewestFirst(recs).map((r) => r.event_id)).toEqual(["new", "mid", "old"]);
    expect(recs.map((r) => r.event_id)).toEqual(["old", "new", "mid"]);
    expect(recordingDuration(recs[0])).toBe("42s");
    expect(recordingDuration(recs[1])).toBe("ongoing");
    expect(recordingDuration(recs[2])).toBe("0s");
    expect(formatScore(0.874)).toBe("87%");
    expect(formatScore(1)).toBe("100%");
    expect(formatScore(-1)).toBe("0%");
    expect(formatScore(Number.NaN)).toBe("—");
    expect(faceTimeText(0)).toBe("—");
    expect(faceDateText(0)).toBe("—");
    expect(faceWhenText(0)).toBe("—");
    expect(faceTimeText(SEC - 60, { time_format: "24hour", timezone: "UTC" })).toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(faceDateText(SEC - 60, { date_style: "short", timezone: "UTC" })).toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(faceSeenAgo(SEC - 300, NOW)).toBe("5m ago");
    expect(faceSeenAgo(0, NOW)).toBe("never");
  });

  it("builds deep links into Live, Playback, Events and the person view", () => {
    expect(faceLiveLink("front_yard")).toBe("/?camera=front_yard");
    expect(faceLiveLink("back yard")).toBe("/?camera=back%20yard");
    expect(openPersonLink("p 1")).toBe("/faces?person=p%201");
    expect(faceEventsLink("ev-1")).toBe("/events?event=ev-1");
    const link = facePlaybackLink({ camera: "front_yard", start_time: 1_700_000_000 }, { timezone: "UTC" });
    expect(link).toMatch(/^#\/playback\?camera=front_yard&day=\d{4}-\d{2}-\d{2}&at=\d+$/);
    const params = new URLSearchParams(link.split("?")[1]);
    expect(params.get("at")).toBe(String(Math.floor(1_700_000_000 - 4)));
  });

  it("validates names, photos and reads a file into a data URL", async () => {
    expect(validatePersonName("  ")).toBe("Enter a name.");
    expect(validatePersonName("Alex")).toBeUndefined();
    expect(validatePersonName("x".repeat(81))).toMatch(/under 80 characters/);

    expect(validateFaceImage({ name: "a.jpg", type: "image/jpeg", size: 1024 })).toBeUndefined();
    expect(validateFaceImage({ name: "a.png", type: "image/png", size: 1024 })).toBeUndefined();
    expect(validateFaceImage({ name: "a.gif", type: "image/gif", size: 1024 })).toBe("Choose a JPEG or PNG image.");
    expect(validateFaceImage({ name: "a.jpg", type: "", size: 1024 })).toBeUndefined();
    expect(validateFaceImage({ name: "a.jpg", type: "image/jpeg", size: FACE_IMAGE_MAX_BYTES + 1 })).toBe(
      "The photo must be 8 MB or smaller.",
    );
    expect(validateFaceImage({ name: "a.jpg", type: "image/jpeg", size: 0 })).toMatch(/empty/);

    const png = new File([new Uint8Array([137, 80, 78, 71])], "face.png", { type: "image/png" });
    const url = await readFileAsDataUrl(png);
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
  });
});

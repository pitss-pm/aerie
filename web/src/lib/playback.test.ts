import { afterEach, describe, expect, it, vi } from "vitest";
import dayjs from "dayjs";
import {
  MAX_SPAN,
  clampSpan,
  dayBounds,
  downloadSnapshot,
  filterRecordings,
  formatPlaybackTime,
  hourRange,
  length,
  motionBins,
  nextRecording,
  overlaps,
  pct,
  piecesForRange,
  playlistDuration,
  playlistTimeAtWallTime,
  rangeLabel,
  recordingAt,
  recordingEnd,
  snapRange,
  snapshotFilename,
  snapshotUrl,
  summaryForDay,
  summaryHour,
  summaryTotals,
  timeAtPct,
  timeOf,
  totals,
  wallTimeAtPlaylistTime,
  type MotionBin,
  type Recording,
  type SummaryDay,
} from "./playback";
import { jsonResponse, stubFetch } from "../test/helpers";

function rec(id: string, start: number, end: number, extra: Partial<Recording> = {}): Recording {
  return { id, start_time: start, end_time: end, duration: end - start, segment_size: 10, motion: 0, objects: 0, ...extra };
}

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  if (originalCreate) URL.createObjectURL = originalCreate;
  else delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
  if (originalRevoke) URL.revokeObjectURL = originalRevoke;
  else delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
});

describe("playback formatting", () => {
  it("shows durations in the shortest round terms", () => {
    expect(length(0)).toBe("0s");
    expect(length(45)).toBe("45s");
    expect(length(125)).toBe("2m 5s");
    expect(length(3660)).toBe("1h 1m");
    expect(length(-10)).toBe("0s");
  });

  it("shows clip positions as m:ss or h:mm:ss", () => {
    expect(formatPlaybackTime(0)).toBe("0:00");
    expect(formatPlaybackTime(59)).toBe("0:59");
    expect(formatPlaybackTime(60)).toBe("1:00");
    expect(formatPlaybackTime(3599)).toBe("59:59");
    expect(formatPlaybackTime(3600)).toBe("1:00:00");
    expect(formatPlaybackTime(3661)).toBe("1:01:01");
    expect(formatPlaybackTime(Number.NaN)).toBe("0:00");
    expect(formatPlaybackTime(-5)).toBe("0:00");
  });

  it("formats local wall clock times", () => {
    const t = dayjs("2026-12-22 09:05:07").unix();
    expect(timeOf(t)).toBe("09:05:07");
  });

  it("labels ranges, noting when they run into the next day", () => {
    const from = dayjs("2026-12-22 10:00:00").unix();
    const to = dayjs("2026-12-22 10:30:05").unix();
    expect(rangeLabel(from, to)).toBe("10:00:00 – 10:30:05");
    const late = dayjs("2026-12-22 23:50:00").unix();
    const next = dayjs("2026-12-23 00:10:00").unix();
    expect(rangeLabel(late, next)).toBe("23:50:00 – 00:10:00 (+1d)");
  });

  it("covers a local day with dayBounds and hourRange", () => {
    const [from, before] = dayBounds("2026-12-22");
    expect(from).toBe(dayjs("2026-12-22").startOf("day").unix());
    expect(before).toBe(dayjs("2026-12-23").startOf("day").unix());
    expect(before - from).toBe(24 * 3600);
    const fifth = hourRange("2026-12-22", 5);
    expect(fifth.from).toBe(dayjs("2026-12-22").startOf("day").add(5, "hour").unix());
    expect(fifth.to).toBe(fifth.from + 3600);
  });
});

describe("recordings", () => {
  const a = rec("a", 100, 200, { motion: 3, segment_size: 2 });
  const b = rec("b", 300, 400, { objects: 1, duration: 120, end_time: 300 });

  it("falls back to the duration when end_time is missing", () => {
    expect(recordingEnd(a)).toBe(200);
    expect(recordingEnd(b)).toBe(420);
  });

  it("orders and clamps ranges", () => {
    expect(snapRange(5, 2)).toEqual({ from: 2, to: 5 });
    expect(snapRange(2, 5)).toEqual({ from: 2, to: 5 });
    expect(clampSpan({ from: 10, to: 10 + MAX_SPAN + 500 })).toEqual({ from: 10, to: 10 + MAX_SPAN });
    expect(clampSpan({ from: 20, to: 10 })).toEqual({ from: 10, to: 20 });
  });

  it("finds recordings by time and overlap", () => {
    const list = [a, b];
    expect(recordingAt(list, 100)?.id).toBe("a");
    expect(recordingAt(list, 200)?.id).toBe("a");
    expect(recordingAt(list, 250)).toBeUndefined();
    expect(recordingAt(list, 350)?.id).toBe("b");
    expect(overlaps(list, 150, 250)).toBe(true);
    expect(overlaps(list, 200, 300)).toBe(false);
    expect(overlaps(list, 420, 500)).toBe(false);
  });

  it("filters and totals recordings", () => {
    const list = [a, b];
    expect(filterRecordings(list, "all")).toHaveLength(2);
    expect(filterRecordings(list, "motion").map((r) => r.id)).toEqual(["a"]);
    expect(filterRecordings(list, "objects").map((r) => r.id)).toEqual(["b"]);
    expect(totals(list)).toEqual({
      duration: 220,
      bytes: 12 * 1024 * 1024,
      motion: 1,
      objects: 1,
    });
  });

  it("finds the next recording", () => {
    expect(nextRecording([b, a], 150)?.id).toBe("b");
    expect(nextRecording([a, b], 400)).toBeUndefined();
  });
});

describe("playlist time mapping", () => {
  // Two recordings with a gap: [10, 20] and [30, 40].
  const list = [rec("a", 10, 20), rec("b", 30, 40)];
  const clip = { from: 12, to: 36 };

  it("cuts recordings to a range and skips gaps", () => {
    expect(piecesForRange(list, clip.from, clip.to)).toEqual([
      { start: 12, end: 20, offset: 0, duration: 8 },
      { start: 30, end: 36, offset: 8, duration: 6 },
    ]);
    expect(playlistDuration(list, clip)).toBe(14);
    expect(playlistDuration(undefined, clip)).toBe(24);
    expect(playlistDuration(list, null)).toBe(0);
  });

  it("leaves out parts shorter than 50 ms", () => {
    expect(piecesForRange([rec("tiny", 1000, 1000.03)], 1000, 1000.03)).toEqual([]);
    expect(piecesForRange([rec("short", 1000, 1000.06)], 1000, 1000.06)).toHaveLength(1);
  });

  it("maps playlist time to wall clock time across gaps", () => {
    expect(wallTimeAtPlaylistTime(list, clip, 0)).toBe(12);
    expect(wallTimeAtPlaylistTime(list, clip, 5)).toBe(17);
    expect(wallTimeAtPlaylistTime(list, clip, 8)).toBe(30);
    expect(wallTimeAtPlaylistTime(list, clip, 10)).toBe(32);
    expect(wallTimeAtPlaylistTime(list, clip, 14)).toBe(36);
    expect(wallTimeAtPlaylistTime(list, clip, 99)).toBe(36);
    // Without the recordings the clip is assumed continuous.
    expect(wallTimeAtPlaylistTime(undefined, { from: 100, to: 200 }, 5)).toBe(105);
    expect(wallTimeAtPlaylistTime(undefined, { from: 100, to: 200 }, 500)).toBe(200);
  });

  it("maps wall clock time back to playlist time, or null in a gap", () => {
    expect(playlistTimeAtWallTime(list, clip, 12)).toBe(0);
    expect(playlistTimeAtWallTime(list, clip, 17)).toBe(5);
    expect(playlistTimeAtWallTime(list, clip, 30)).toBe(8);
    expect(playlistTimeAtWallTime(list, clip, 36)).toBe(14);
    expect(playlistTimeAtWallTime(list, clip, 25)).toBeNull();
    expect(playlistTimeAtWallTime(list, clip, 5)).toBeNull();
    expect(playlistTimeAtWallTime(undefined, { from: 100, to: 200 }, 105)).toBe(5);
  });
});

describe("summary and timeline geometry", () => {
  const days: SummaryDay[] = [
    { day: "2026-12-21", events: 1, hours: [{ hour: "10", events: 1, motion: 2, objects: 0, duration: 60 }] },
    { day: "2026-12-22", events: 3, hours: [{ hour: "09", events: 3, motion: 4, objects: 1, duration: 1800 }] },
  ];

  it("finds a day and an hour in the summary", () => {
    expect(summaryForDay(days, "2026-12-22")?.events).toBe(3);
    expect(summaryForDay(days, "2026-12-20")).toBeUndefined();
    expect(summaryHour(days[1], 9)?.duration).toBe(1800);
    expect(summaryHour(days[1], 10)).toBeUndefined();
    expect(summaryTotals(days[1].hours)).toEqual({ duration: 1800, motion: 4, events: 3 });
  });

  it("places motion bins in the slots of a range", () => {
    const bins: MotionBin[] = [
      { start_time: 300, motion: 50, camera: "front" },
      { start_time: 900, motion: 20, camera: "front" },
    ];
    const slots = motionBins(bins, 0, 1200);
    expect(slots).toHaveLength(4);
    expect(slots[1]?.motion).toBe(50);
    expect(slots[3]?.motion).toBe(20);
    expect(slots[0]).toBeNull();
    expect(motionBins([{ start_time: -300, motion: 1, camera: "x" }], 0, 600)[0]).toBeNull();
  });

  it("converts between times and percentages", () => {
    expect(pct(50, 0, 100)).toBe(50);
    expect(pct(-10, 0, 100)).toBe(0);
    expect(pct(200, 0, 100)).toBe(100);
    expect(pct(5, 10, 10)).toBe(0);
    expect(timeAtPct(50, 0, 100)).toBe(50);
    expect(timeAtPct(-5, 0, 100)).toBe(0);
    expect(timeAtPct(150, 0, 100)).toBe(100);
  });
});

describe("snapshots", () => {
  it("builds the snapshot URL and filename", () => {
    expect(snapshotUrl("front yard", 1000.5)).toBe("/api/front%20yard/recordings/1000.500/snapshot.jpg");
    const t = dayjs("2026-12-22 14:03:04").unix();
    expect(snapshotFilename("front yard", t)).toBe("aerie-front-yard-20261222-140304.jpg");
    expect(snapshotFilename("", t)).toBe("aerie-camera-20261222-140304.jpg");
  });

  it("downloads a snapshot as a file", async () => {
    vi.useFakeTimers();
    const blob = new Blob(["jpeg"], { type: "image/jpeg" });
    const fetchMock = stubFetch(() => ({ ok: true, status: 200, statusText: "OK", blob: async () => blob }) as unknown as Response);
    const create = vi.fn(() => "blob:snapshot");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await downloadSnapshot("/api/front/recordings/1000.000/snapshot.jpg", "shot.jpg");

    expect(fetchMock).toHaveBeenCalledWith("/api/front/recordings/1000.000/snapshot.jpg", { credentials: "same-origin" });
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector("a")).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(revoke).toHaveBeenCalledWith("blob:snapshot");
  });

  it("reports why a snapshot could not be saved", async () => {
    stubFetch(() => jsonResponse({ message: "Recording not found." }, 404, "Not Found"));
    await expect(downloadSnapshot("/api/front/recordings/1.000/snapshot.jpg", "shot.jpg")).rejects.toThrow(
      "Recording not found.",
    );
    stubFetch(() => jsonResponse({}, 500, "Internal Server Error"));
    await expect(downloadSnapshot("/api/front/recordings/1.000/snapshot.jpg", "shot.jpg")).rejects.toThrow(
      "Internal Server Error",
    );
  });
});

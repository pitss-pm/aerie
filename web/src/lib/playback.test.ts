import { afterEach, describe, expect, it, vi } from "vitest";
import dayjs from "dayjs";
import {
  MAX_SPAN,
  PLAYBACK_MUTED_KEY,
  PLAYBACK_RATE_KEY,
  clampSpan,
  clipFilename,
  clipUrl,
  clockFromConfig,
  clockTextConverter,
  dayBounds,
  dayKey,
  downloadClip,
  downloadSnapshot,
  eventDaysFromSummary,
  hourOf,
  hourSpanLabels,
  hourSpans,
  isSafari,
  loadPlaybackMuted,
  loadPlaybackRate,
  loadSavedPlaybackRate,
  pickerDayjs,
  playbackHash,
  playbackRates,
  playbackStateFromHash,
  savePlaybackMuted,
  savePlaybackRate,
  todayKey,
  validDay,
  validTimeZone,
  filterRecordings,
  formatPlaybackTime,
  hourRange,
  length,
  motionBins,
  nextRecording,
  overlaps,
  pct,
  pickerRange,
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
  wallTimeOnDay,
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

  it("formats 12 hour clocks from the config", () => {
    const t = dayjs("2026-12-22 09:05:07").unix();
    expect(clockFromConfig({ time_format: "12hour" })).toEqual({ hour12: true, timezone: undefined });
    expect(clockFromConfig({ time_format: "24hour", timezone: "Asia/Tokyo" })).toEqual({
      hour12: false,
      timezone: "Asia/Tokyo",
    });
    // An unknown or unsupported timezone is ignored instead of crashing.
    expect(clockFromConfig({ time_format: "24hour", timezone: "Mars/Olympus" })).toEqual({
      hour12: false,
      timezone: undefined,
    });
    expect(validTimeZone("UTC")).toBe("UTC");
    expect(validTimeZone("Mars/Olympus")).toBeUndefined();
    expect(validTimeZone("  ")).toBeUndefined();
    const twelve = { hour12: true };
    expect(timeOf(t, twelve)).toBe("09:05:07 AM");
    expect(hourOf(t, twelve)).toBe("09:05 AM");
    expect(rangeLabel(t, t + 3600, twelve)).toBe("09:05:07 AM – 10:05:07 AM");
    // 09:05 local (whatever the test host's zone) is formatted in Tokyo time.
    const noonUTC = Math.floor(Date.UTC(2026, 11, 22, 3, 5, 7) / 1000);
    expect(timeOf(noonUTC, { hour12: false, timezone: "Asia/Tokyo" })).toBe("12:05:07");
    expect(hourOf(noonUTC, { hour12: true, timezone: "Asia/Tokyo" })).toBe("12:05 PM");
    expect(timeOf(noonUTC, { hour12: true, timezone: "America/New_York" })).toBe("10:05:07 PM");
  });

  it("computes day bounds and keys in a configured timezone", () => {
    const utc = (s: string) => Math.floor(new Date(s).getTime() / 1000);
    expect(dayBounds("2026-12-22", "Asia/Tokyo")).toEqual([
      utc("2026-12-21T15:00:00Z"),
      utc("2026-12-22T15:00:00Z"),
    ]);
    expect(dayKey(utc("2026-12-22T16:00:00Z"), "Asia/Tokyo")).toBe("2026-12-23");
    expect(dayKey(utc("2026-12-22T16:00:00Z"), "UTC")).toBe("2026-12-22");
    expect(hourSpans("2026-12-22", "UTC")).toHaveLength(24);
    const utcSpans = hourSpans("2026-12-22", "UTC");
    expect(hourSpanLabels(utcSpans, undefined, "UTC")[0]).toEqual({ start: "00:00", end: "01:00" });
    expect(hourSpanLabels(utcSpans, undefined, "UTC")[23]).toEqual({ start: "23:00", end: "24:00" });
    expect(hourSpanLabels(utcSpans, { hour12: true, timezone: "UTC" })[23]).toEqual({
      start: "11:00 PM",
      end: "12:00 AM",
    });
    // "Today" follows the configured timezone across a calendar date boundary.
    const instant = utc("2026-12-22T10:00:00Z");
    expect(todayKey("Pacific/Midway", instant)).toBe("2026-12-21");
    expect(todayKey("UTC", instant)).toBe("2026-12-22");
    expect(todayKey("Pacific/Kiritimati", instant)).toBe("2026-12-23");
    expect(todayKey("Mars/Olympus", instant)).toBe(todayKey(undefined, instant));
    expect(todayKey(undefined, instant)).toBe(dayjs.unix(instant).format("YYYY-MM-DD"));
  });

  it("builds picker values in the configured clock so display and input agree", () => {
    const instant = Math.floor(Date.UTC(2026, 11, 22, 10, 15, 30) / 1000);
    const utc = { hour12: false, timezone: "UTC" };
    const shown = pickerDayjs(instant, utc);
    expect([shown.format("YYYY-MM-DD"), shown.hour(), shown.minute(), shown.second()]).toEqual([
      "2026-12-22",
      10,
      15,
      30,
    ]);
    const ny = pickerDayjs(instant, { hour12: false, timezone: "America/New_York" });
    expect([ny.hour(), ny.minute(), ny.second()]).toEqual([5, 15, 30]);
    // Feeding the visible fields back through pickerRange selects the same
    // instant in the configured timezone.
    const [from, before] = dayBounds("2026-12-22", "UTC");
    const picked = pickerRange(
      from,
      before,
      hourSpans("2026-12-22", "UTC"),
      { hour: shown.hour(), minute: shown.minute(), second: shown.second() },
      { hour: 10, minute: 30, second: 0 },
    );
    expect(picked.range?.from).toBe(instant);
    expect(picked.range?.to).toBe(instant + 14 * 60 + 30);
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
    // Contiguous recordings meet at a boundary: the time belongs to the
    // recording that still has time left, never the zero-length end of the
    // previous one.
    const first = rec("first", 1000, 1600);
    const second = rec("second", 1600, 2200);
    expect(recordingAt([first, second], 1600)?.id).toBe("second");
    expect(recordingAt([first, second], 1599)?.id).toBe("first");
    expect(recordingAt([first, second], 2200)?.id).toBe("second");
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

describe("playback address bar state", () => {
  it("round-trips camera, day, range and filter", () => {
    const range = { from: 1797908400.5, to: 1797912000.25 };
    const hash = playbackHash({ camera: "front yard", day: "2026-12-22", range, filter: "motion" });
    expect(hash.startsWith("#/playback?")).toBe(true);
    const parsed = playbackStateFromHash(hash);
    expect(parsed).toEqual({ camera: "front yard", day: "2026-12-22", range, filter: "motion" });
  });

  it("omits defaults and rejects bad values", () => {
    expect(playbackHash({ camera: "front", day: "2026-12-22", range: null, filter: "all" })).toBe(
      "#/playback?camera=front&day=2026-12-22",
    );
    expect(playbackStateFromHash("#/playback")).toEqual({ camera: undefined, day: undefined, range: null, filter: "all" });
    expect(playbackStateFromHash("#/playback?camera=front&day=2026-02-31&filter=bogus&from=5&to=1")).toEqual({
      camera: "front",
      day: undefined,
      range: null,
      filter: "all",
    });
    expect(validDay("2026-12-22")).toBe("2026-12-22");
    expect(validDay("2026-13-01")).toBeUndefined();
    expect(validDay("today")).toBeUndefined();
    // A range longer than one playlist is clamped to 25 hours.
    const long = playbackStateFromHash("#/playback?from=1000&to=200000");
    expect(long.range).toEqual({ from: 1000, to: 1000 + MAX_SPAN });
  });
});

describe("clip download", () => {
  it("builds the clip URL and filename", () => {
    expect(clipUrl("front yard", { from: 1000.5, to: 1010 })).toBe("/api/front%20yard/start/1000.500/end/1010.000/clip.mp4");
    const t = dayjs("2026-12-22 14:03:04").unix();
    expect(clipFilename("front yard", t)).toBe("aerie-front-yard-20261222-140304.mp4");
    expect(clipFilename("", t)).toBe("aerie-camera-20261222-140304.mp4");
  });

  it("downloads a clip as a file and reports failures", async () => {
    const blob = new Blob(["mp4"], { type: "video/mp4" });
    const fetchMock = stubFetch(() => ({ ok: true, status: 200, statusText: "OK", blob: async () => blob }) as unknown as Response);
    const create = vi.fn(() => "blob:clip");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await downloadClip("/api/front/start/1.000/end/2.000/clip.mp4", "clip.mp4");
    expect(fetchMock).toHaveBeenCalledWith("/api/front/start/1.000/end/2.000/clip.mp4", { credentials: "same-origin" });
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledTimes(1);

    stubFetch(() => jsonResponse({ message: "No recordings found." }, 404, "Not Found"));
    await expect(downloadClip("/api/front/start/1.000/end/2.000/clip.mp4", "clip.mp4")).rejects.toThrow(
      "No recordings found.",
    );
  });
});

describe("playback preferences", () => {
  afterEach(() => localStorage.clear());

  it("offers more rates outside Safari", () => {
    expect(isSafari("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe(true);
    expect(isSafari("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")).toBe(true);
    expect(isSafari("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")).toBe(false);
    expect(playbackRates("Mozilla/5.0 (iPhone) Version/18.0 Mobile Safari/604.1")).toEqual([0.5, 1, 2]);
    expect(playbackRates("Mozilla/5.0 Chrome/130.0 Safari/537.36")).toEqual([0.5, 1, 2, 4, 8, 16]);
  });

  it("remembers the playback rate and mute state", () => {
    expect(loadPlaybackRate()).toBe(1);
    expect(loadPlaybackMuted()).toBe(true);
    savePlaybackRate(8);
    savePlaybackMuted(false);
    expect(localStorage.getItem(PLAYBACK_RATE_KEY)).toBe("8");
    expect(localStorage.getItem(PLAYBACK_MUTED_KEY)).toBe("false");
    expect(loadPlaybackRate()).toBe(8);
    expect(loadPlaybackMuted()).toBe(false);
    // A rate Safari cannot play, or garbage, falls back to 1x.
    expect(loadPlaybackRate("Mozilla/5.0 (iPhone) Version/18.0 Mobile Safari/604.1")).toBe(1);
    localStorage.setItem(PLAYBACK_RATE_KEY, "3");
    expect(loadPlaybackRate()).toBe(1);
    // The saved-rate reader distinguishes a valid saved rate from a fallback,
    // so the player can fall through to the Settings default instead of 1x.
    expect(loadSavedPlaybackRate()).toBeUndefined();
    localStorage.setItem(PLAYBACK_RATE_KEY, "2");
    expect(loadSavedPlaybackRate()).toBe(2);
    expect(loadSavedPlaybackRate("Mozilla/5.0 (iPhone) Version/18.0 Mobile Safari/604.1")).toBe(2);
    localStorage.setItem(PLAYBACK_RATE_KEY, "16");
    expect(loadSavedPlaybackRate()).toBe(16);
    expect(loadSavedPlaybackRate("Mozilla/5.0 (iPhone) Version/18.0 Mobile Safari/604.1")).toBeUndefined();
    localStorage.setItem(PLAYBACK_MUTED_KEY, "nonsense");
    expect(loadPlaybackMuted()).toBe(true);
  });
});

describe("event day markers", () => {
  it("sums event summary groups per camera and day", () => {
    const groups = [
      { camera: "front", label: "motion", day: "2026-12-22", count: 3 },
      { camera: "front", label: "person", day: "2026-12-22", count: 2 },
      { camera: "back", label: "motion", day: "2026-12-21", count: 4 },
    ];
    expect(eventDaysFromSummary(groups, "front")).toEqual({ "2026-12-22": 5 });
    expect(eventDaysFromSummary(groups)).toEqual({ "2026-12-22": 5, "2026-12-21": 4 });
    expect(eventDaysFromSummary(undefined, "front")).toEqual({});
  });
});

describe("timeline clock adapter", () => {
  it("formats 24 hour strings as 12 hour AM/PM", () => {
    const convert = clockTextConverter({ hour12: true }, 0, 86400)!;
    expect(convert("Cursor 10:10:00")).toBe("Cursor 10:10:00 AM");
    expect(convert("10:10 – 10:15 · 5m 0s")).toBe("10:10 AM – 10:15 AM · 5m 0s");
    expect(convert("14:05:09, recorded")).toBe("02:05:09 PM, recorded");
    expect(convert("00:00")).toBe("12:00 AM");
    expect(convert("24:00")).toBe("12:00 AM");
    expect(convert("1h 0m · 15 events")).toBe("1h 0m · 15 events");
    // Converting already converted text does not double the AM/PM suffix.
    const once = convert("Cursor 10:10:00 · 10:10 – 10:15 · 14:05:09, recorded · 00:00 · 24:00");
    expect(once).toBe("Cursor 10:10:00 AM · 10:10 AM – 10:15 AM · 02:05:09 PM, recorded · 12:00 AM · 12:00 AM");
    expect(convert(once)).toBe(once);
    // No conversion when the browser 24 hour clock is already right.
    expect(clockTextConverter({ hour12: false }, 0, 86400)).toBeNull();
    expect(clockTextConverter(undefined, 0, 86400)).toBeNull();
  });

  it("formats strings in the configured timezone", () => {
    const [from, before] = dayBounds("2026-12-22");
    const clock = { hour12: false, timezone: "UTC" };
    const convert = clockTextConverter(clock, from, before)!;
    const midnight = hourOf(from, clock);
    expect(midnight).not.toBe("00:00");
    expect(convert("00:00")).toBe(midnight);
    expect(convert("00:00:30")).toBe(`${midnight}:30`);
    expect(convert("23:59")).toBe(hourOf(before - 60, clock));
    // 12 hour plus timezone.
    const twelve = clockTextConverter({ hour12: true, timezone: "UTC" }, from, before)!;
    expect(twelve("00:00:30")).toBe(`${hourOf(from, { hour12: true, timezone: "UTC" }).replace(/\s(AM|PM)$/, ":30 $1")}`);
  });
});

describe("range picker bounds", () => {
  it("maps same-day picks and rejects cross-midnight ones", () => {
    const [from, before] = dayBounds("2026-12-22");
    const spans = hourSpans("2026-12-22");
    expect(wallTimeOnDay(from, spans, { hour: 10, minute: 30, second: 15 })).toBe(from + 10 * 3600 + 1815);
    expect(pickerRange(from, before, spans, { hour: 10, minute: 0, second: 0 }, { hour: 11, minute: 0, second: 0 })).toEqual({
      range: { from: from + 10 * 3600, to: from + 11 * 3600 },
    });
    // 23:00 to 01:00 would cross midnight: clearly rejected instead of moving to another day.
    expect(pickerRange(from, before, spans, { hour: 23, minute: 0, second: 0 }, { hour: 1, minute: 0, second: 0 })).toEqual({
      error: "The range must end after it starts on the same day.",
    });
    // Midnight as the end means the end of the selected day.
    expect(pickerRange(from, before, spans, { hour: 23, minute: 0, second: 0 }, { hour: 0, minute: 0, second: 0 })).toEqual({
      range: { from: from + 23 * 3600, to: before },
    });
    // Same start and end is rejected unless both are midnight (the whole day).
    expect(pickerRange(from, before, spans, { hour: 10, minute: 0, second: 0 }, { hour: 10, minute: 0, second: 0 }).error).toBeDefined();
    expect(pickerRange(from, before, spans, { hour: 0, minute: 0, second: 0 }, { hour: 0, minute: 0, second: 0 })).toEqual({
      range: { from, to: before },
    });
  });
});

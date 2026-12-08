import { describe, expect, it } from "vitest";
import {
  SENSITIVITY_DEFAULTS,
  SENSITIVITY_PRESETS,
  aggregateActivity,
  cameraNamesFrom,
  cameraTitle,
  clampSensitivityValue,
  countEnabled,
  draftFrom,
  latestByCamera,
  localDayKey,
  payloadFrom,
  sameBoolMap,
  sameDraft,
  sameMotionSensitivity,
  scoreLabel,
  sensitivityDraftFrom,
  sensitivityPayloadFrom,
  sensitivityPresetKey,
  sensitivityPresetLabel,
  sensitivityPresetValues,
  timeAgo,
  typeHelp,
  typeKeysFrom,
  typeTitle,
} from "./model";
import type { DetectionEvent, EventSummaryGroup } from "./types";

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const TODAY = localDayKey(NOW);

function ev(partial: Partial<DetectionEvent> & { id: string }): DetectionEvent {
  return {
    camera: "front",
    label: "motion",
    start_time: NOW / 1000 - 20,
    end_time: null,
    score: 0.8,
    top_score: 0.9,
    stationary: false,
    box: [0, 0, 10, 10],
    zones: [],
    entered_zones: [],
    has_clip: false,
    has_snapshot: false,
    ...partial,
  };
}

function group(partial: Partial<EventSummaryGroup>): EventSummaryGroup {
  return { camera: "front", label: "motion", day: TODAY, count: 1, ...partial };
}

describe("detection key lists", () => {
  it("always lists the built-in motion type first and keeps labels unique", () => {
    expect(typeKeysFrom([], undefined)).toEqual(["motion"]);
    expect(typeKeysFrom(["person", "car", "person", " motion ", ""], undefined)).toEqual(["motion", "person", "car"]);
    expect(typeKeysFrom(["Person"], undefined)).toEqual(["motion", "Person"]);
  });

  it("keeps saved type keys that are no longer in /api/labels, sorted", () => {
    const keys = typeKeysFrom(["person"], { types: { zebra: false, car: true, person: false, motion: true } });
    expect(keys).toEqual(["motion", "person", "car", "zebra"]);
  });

  it("builds camera names from settings cameras then saved extra keys", () => {
    expect(cameraNamesFrom({ cameras: [{ name: "front" }, { name: "drive" }, { name: "front" }, {}] })).toEqual([
      "front",
      "drive",
    ]);
    expect(
      cameraNamesFrom({
        cameras: [{ name: "front" }],
        extras: { cameras: { gate: false, back: true, front: false } },
      }),
    ).toEqual(["front", "back", "gate"]);
    expect(cameraNamesFrom({})).toEqual([]);
  });
});

describe("draft and payload", () => {
  const typeKeys = ["motion", "person", "car"];
  const cameras = ["front", "drive"];

  it("treats missing values as on and explicit false as off, with default sensitivity", () => {
    expect(draftFrom(undefined, typeKeys, cameras)).toEqual({
      enabled: true,
      motion: true,
      detection: true,
      events: true,
      types: { motion: true, person: true, car: true },
      cameras: { front: true, drive: true },
      sensitivity: { motion_threshold: 30, motion_contour_area: 10, detection_min_size_pct: 0.1, detection_min_area: 0 },
    });
    const draft = draftFrom(
      {
        enabled: false,
        motion: false,
        detection: true,
        events: false,
        types: { person: false, car: true },
        cameras: { drive: false },
      },
      typeKeys,
      cameras,
    );
    expect(draft).toEqual({
      enabled: false,
      motion: false,
      detection: true,
      events: false,
      types: { motion: true, person: false, car: true },
      cameras: { front: true, drive: false },
      sensitivity: { motion_threshold: 30, motion_contour_area: 10, detection_min_size_pct: 0.1, detection_min_area: 0 },
    });
  });

  it("writes every displayed key in the PUT payload", () => {
    const draft = draftFrom({ types: { person: false } }, typeKeys, cameras);
    const payload = payloadFrom(draft, typeKeys, cameras);
    expect(payload).toEqual({
      enabled: true,
      motion: true,
      detection: true,
      events: true,
      types: { motion: true, person: false, car: true },
      cameras: { front: true, drive: true },
      sensitivity: { motion_threshold: 30, motion_contour_area: 10, detection_min_share: 0.001, detection_min_area: 0 },
    });
    expect(Object.keys(payload)).toEqual(["enabled", "motion", "detection", "events", "types", "cameras", "sensitivity"]);
    expect(Object.keys(payload.types)).toEqual(typeKeys);
    expect(Object.keys(payload.cameras)).toEqual(cameras);
  });

  it("compares drafts and boolean maps", () => {
    const a = draftFrom({}, typeKeys, cameras);
    const b = draftFrom({ types: { motion: true } }, typeKeys, cameras);
    expect(sameDraft(a, b)).toBe(true);
    expect(sameDraft(a, { ...a, events: false })).toBe(false);
    expect(sameDraft(a, { ...a, types: { ...a.types, car: false } })).toBe(false);
    expect(sameDraft(a, { ...a, cameras: { ...a.cameras, drive: false } })).toBe(false);
    expect(sameDraft(a, { ...a, sensitivity: { ...a.sensitivity, motion_threshold: 50 } })).toBe(false);
    expect(sameBoolMap({ a: true }, { a: true })).toBe(true);
    expect(sameBoolMap({ a: true }, { a: true, b: true })).toBe(false);
    expect(countEnabled({ a: true, b: false, c: true }, ["a", "b", "c"])).toBe(2);
  });

  it("round-trips sensitivity between displayed percent and API share", () => {
    const draft = sensitivityDraftFrom({
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_share: 0.003,
      detection_min_area: 120,
    });
    expect(draft).toEqual({
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_size_pct: 0.3,
      detection_min_area: 120,
    });
    expect(sensitivityPayloadFrom(draft)).toEqual({
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_share: 0.003,
      detection_min_area: 120,
    });
    // 0.05% in the UI is 0.0005 as an API share, and 0.5% is 0.005.
    expect(sensitivityPayloadFrom({ ...draft, detection_min_size_pct: 0.05 }).detection_min_share).toBe(0.0005);
    expect(sensitivityPayloadFrom({ ...draft, detection_min_size_pct: 0.5 }).detection_min_share).toBe(0.005);
    expect(sensitivityDraftFrom({ detection_min_share: 0.0005 }).detection_min_size_pct).toBe(0.05);
    // Missing or zero values fall back to effective defaults.
    expect(sensitivityDraftFrom(undefined)).toEqual(SENSITIVITY_DEFAULTS);
    expect(sensitivityDraftFrom({ motion_threshold: 0, motion_contour_area: 0, detection_min_share: 0 })).toEqual(
      SENSITIVITY_DEFAULTS,
    );
    // A payload through draftFrom and payloadFrom is stable.
    const extras = { sensitivity: { motion_threshold: 55, motion_contour_area: 25, detection_min_share: 0.0075, detection_min_area: 250 } };
    const roundTrip = payloadFrom(draftFrom(extras, typeKeys, cameras), typeKeys, cameras);
    expect(roundTrip.sensitivity).toEqual(extras.sensitivity);
  });

  it("clamps sensitivity values to the control ranges and precision", () => {
    expect(clampSensitivityValue("motion_threshold", 0)).toBe(1);
    expect(clampSensitivityValue("motion_threshold", 999)).toBe(255);
    expect(clampSensitivityValue("motion_threshold", 31.6)).toBe(32);
    expect(clampSensitivityValue("motion_contour_area", 0)).toBe(1);
    expect(clampSensitivityValue("motion_contour_area", 5000)).toBe(1000);
    expect(clampSensitivityValue("detection_min_size_pct", 0)).toBe(0.01);
    expect(clampSensitivityValue("detection_min_size_pct", 0.333)).toBe(0.33);
    expect(clampSensitivityValue("detection_min_size_pct", 50)).toBe(20);
    expect(clampSensitivityValue("detection_min_area", -5)).toBe(0);
    expect(clampSensitivityValue("detection_min_area", 500000)).toBe(100000);
    expect(clampSensitivityValue("detection_min_area", Number.NaN)).toBe(0);
    // Payload clamps too, so a hand-edited draft cannot send invalid values.
    expect(sensitivityPayloadFrom({ motion_threshold: -1, motion_contour_area: 0, detection_min_size_pct: 99, detection_min_area: -20 })).toEqual({
      motion_threshold: 1,
      motion_contour_area: 1,
      detection_min_share: 0.2,
      detection_min_area: 0,
    });
  });

  it("recognises the sensitivity presets and falls back to Custom", () => {
    expect(SENSITIVITY_PRESETS.map((p) => [p.key, p.label, p.values])).toEqual([
      ["high", "High sensitivity", { motion_threshold: 20, motion_contour_area: 5, detection_min_size_pct: 0.05, detection_min_area: 0 }],
      ["balanced", "Balanced", { motion_threshold: 30, motion_contour_area: 10, detection_min_size_pct: 0.1, detection_min_area: 0 }],
      ["low", "Low sensitivity", { motion_threshold: 50, motion_contour_area: 40, detection_min_size_pct: 0.5, detection_min_area: 0 }],
    ]);
    for (const preset of SENSITIVITY_PRESETS) {
      expect(sensitivityPresetKey(preset.values)).toBe(preset.key);
      expect(sensitivityPresetLabel(preset.values)).toBe(preset.label);
      expect(sensitivityPresetValues(preset.key)).toEqual(preset.values);
      // Returned values are copies, so editing a draft cannot mutate a preset.
      sensitivityPresetValues(preset.key).motion_threshold = 99;
      expect(preset.values.motion_threshold).not.toBe(99);
    }
    const custom = { ...SENSITIVITY_DEFAULTS, detection_min_size_pct: 1.5 };
    expect(sensitivityPresetKey(custom)).toBe("custom");
    expect(sensitivityPresetLabel(custom)).toBe("Custom");
    expect(sameMotionSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, detection_min_area: 500 })).toBe(true);
    expect(sameMotionSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, motion_contour_area: 20 })).toBe(false);
  });

  it("writes clear type titles, help and camera titles", () => {
    expect(typeTitle("motion")).toBe("Motion detection");
    expect(typeTitle("person")).toBe("Person detection");
    expect(typeTitle("traffic_light")).toBe("Traffic Light detection");
    expect(typeHelp("motion")).toMatch(/Built-in motion-box detector/);
    expect(typeHelp("person")).toMatch(/detection model produces the "person" label/);
    expect(cameraTitle("front_yard")).toBe("Front Yard");
    expect(cameraTitle("cam0")).toBe("Cam0");
  });
});

describe("time and score formatting", () => {
  it("formats relative times from epoch seconds", () => {
    const now = NOW;
    const sec = now / 1000;
    expect(timeAgo(sec - 3, now)).toBe("just now");
    expect(timeAgo(sec - 42, now)).toBe("42s ago");
    expect(timeAgo(sec - 300, now)).toBe("5m ago");
    expect(timeAgo(sec - 7200, now)).toBe("2h ago");
    expect(timeAgo(sec - 3 * 86400, now)).toBe("3d ago");
    expect(timeAgo(sec + 30, now)).toBe("just now");
    expect(timeAgo(NaN, now)).toBe("—");
  });

  it("formats scores as clamped percentages", () => {
    expect(scoreLabel(0.924)).toBe("92%");
    expect(scoreLabel(1)).toBe("100%");
    expect(scoreLabel(-1)).toBe("0%");
    expect(scoreLabel(0.0024)).toBe("<1%");
    expect(scoreLabel(0)).toBe("0%");
    expect(scoreLabel(Number.NaN)).toBe("—");
  });
});

describe("aggregateActivity", () => {
  const events = [
    ev({ id: "a", label: "person", camera: "front", start_time: NOW / 1000 - 30, score: 0.9 }),
    ev({ id: "b", label: "motion", camera: "drive", start_time: NOW / 1000 - 120, score: 0.7 }),
    ev({ id: "c", label: "person", camera: "front", start_time: NOW / 1000 - 600 }),
  ];
  const summary: EventSummaryGroup[] = [
    group({ camera: "front", label: "person", day: TODAY, count: 4 }),
    group({ camera: "drive", label: "motion", day: TODAY, count: 2 }),
    group({ camera: "drive", label: "motion", day: "2026-12-21", count: 3 }),
  ];

  it("uses the grouped summary when available", () => {
    const a = aggregateActivity({
      events,
      total: 12,
      summary,
      summaryOk: true,
      overview: { cameras: [{ name: "front", motion: true }, { name: "drive", motion: false }] },
      now: NOW,
    });
    expect(a.todayKey).toBe(TODAY);
    expect(a.today).toBe(6);
    expect(a.total).toBe(12);
    expect(a.events).toBe(events);
    expect(a.byLabel).toEqual([
      { label: "motion", count: 5 },
      { label: "person", count: 4 },
    ]);
    expect(a.labelSource).toBe("summary");
    expect(a.cameraCounts).toEqual({ front: 4, drive: 5 });
    expect(a.cameraCountSource).toBe("summary");
    expect(a.camerasWithMotion).toEqual(["front"]);
    expect(a.fetchedAt).toBe(NOW);

    const latest = latestByCamera(events);
    expect(latest.front.id).toBe("a");
    expect(latest.drive.id).toBe("b");
  });

  it("never invents today's count when the summary fails and falls back to the recent page", () => {
    const a = aggregateActivity({
      events,
      total: 3,
      summary: [],
      summaryOk: false,
      overview: null,
      now: NOW,
    });
    expect(a.today).toBeNull();
    expect(a.labelSource).toBe("recent");
    expect(a.byLabel).toEqual([
      { label: "person", count: 2 },
      { label: "motion", count: 1 },
    ]);
    expect(a.cameraCountSource).toBe("recent");
    expect(a.cameraCounts).toEqual({ front: 2, drive: 1 });
    expect(a.camerasWithMotion).toEqual([]);
    expect(a.overview).toBeNull();
  });

  it("handles empty input", () => {
    const a = aggregateActivity({ events: [], total: 0, summary: [], summaryOk: true, overview: {}, now: NOW });
    expect(a.today).toBe(0);
    expect(a.byLabel).toEqual([]);
    expect(a.cameraCounts).toEqual({});
    expect(a.camerasWithMotion).toEqual([]);
  });
});

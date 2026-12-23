import { describe, expect, it } from "vitest";
import {
  PEOPLE_SENSITIVITY_DEFAULTS,
  SENSITIVITY_DEFAULTS,
  SENSITIVITY_PRESETS,
  addGroup,
  aggregateActivity,
  cameraNamesFrom,
  cameraTitle,
  clampSensitivityValue,
  cleanGroups,
  copyGroups,
  countEnabled,
  draftFrom,
  latestByCamera,
  localDayKey,
  payloadFrom,
  peopleCountLabel,
  personDisplayName,
  personThumbnail,
  removeGroup,
  renameGroup,
  sameBoolMap,
  sameDraft,
  sameGroups,
  sameMotionSensitivity,
  sameSensitivity,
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
  validateGroupCameras,
  validateGroupName,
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
  const defaultSensitivity = { motion_threshold: 30, motion_contour_area: 10, detection_min_size_pct: 0.1, detection_min_area: 0, ...PEOPLE_SENSITIVITY_DEFAULTS };
  const defaultPayloadSensitivity = {
    motion_threshold: 30,
    motion_contour_area: 10,
    detection_min_share: 0.001,
    detection_min_area: 0,
    face_min_size: 24,
    people_min_similarity: 0.7,
    face_merge_similarity: 0.75,
    people_window_seconds: 30,
  };

  it("treats missing values as on (people off) and explicit false as off, with default sensitivity", () => {
    expect(draftFrom(undefined, typeKeys, cameras)).toEqual({
      enabled: true,
      motion: true,
      detection: true,
      events: true,
      people: false,
      pause_on_battery: false,
      types: { motion: true, person: true, car: true },
      cameras: { front: true, drive: true },
      groups: {},
      sensitivity: defaultSensitivity,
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
      people: false,
      pause_on_battery: false,
      types: { motion: true, person: false, car: true },
      cameras: { front: true, drive: false },
      groups: {},
      sensitivity: defaultSensitivity,
    });
    expect(draftFrom({ people: true, pause_on_battery: true, groups: { Porch: ["front"] } }, typeKeys, cameras)).toMatchObject({
      people: true,
      pause_on_battery: true,
      groups: { Porch: ["front"] },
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
      people: false,
      pause_on_battery: false,
      types: { motion: true, person: false, car: true },
      cameras: { front: true, drive: true },
      groups: {},
      sensitivity: defaultPayloadSensitivity,
    });
    expect(payloadFrom({ ...draft, pause_on_battery: true }, typeKeys, cameras).pause_on_battery).toBe(true);
    expect(Object.keys(payload)).toEqual([
      "enabled",
      "motion",
      "detection",
      "events",
      "people",
      "pause_on_battery",
      "types",
      "cameras",
      "groups",
      "sensitivity",
    ]);
    expect(Object.keys(payload.types)).toEqual(typeKeys);
    expect(Object.keys(payload.cameras)).toEqual(cameras);
  });

  it("compares drafts and boolean maps", () => {
    const a = draftFrom({}, typeKeys, cameras);
    const b = draftFrom({ types: { motion: true } }, typeKeys, cameras);
    expect(sameDraft(a, b)).toBe(true);
    expect(sameDraft(a, { ...a, events: false })).toBe(false);
    expect(sameDraft(a, { ...a, people: true })).toBe(false);
    expect(sameDraft(a, { ...a, pause_on_battery: true })).toBe(false);
    expect(sameDraft(a, { ...a, groups: { Porch: ["front"] } })).toBe(false);
    expect(sameDraft(a, { ...a, types: { ...a.types, car: false } })).toBe(false);
    expect(sameDraft(a, { ...a, cameras: { ...a.cameras, drive: false } })).toBe(false);
    expect(sameDraft(a, { ...a, sensitivity: { ...a.sensitivity, motion_threshold: 50 } })).toBe(false);
    expect(sameDraft(a, { ...a, sensitivity: { ...a.sensitivity, face_min_size: 32 } })).toBe(false);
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
      face_min_size: 32,
      people_min_similarity: 0.85,
      face_merge_similarity: 0.8,
      people_window_seconds: 60,
    });
    expect(draft).toEqual({
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_size_pct: 0.3,
      detection_min_area: 120,
      face_min_size: 32,
      people_match_pct: 85,
      face_merge_pct: 80,
      people_window_seconds: 60,
    });
    expect(sensitivityPayloadFrom(draft)).toEqual({
      motion_threshold: 50,
      motion_contour_area: 40,
      detection_min_share: 0.003,
      detection_min_area: 120,
      face_min_size: 32,
      people_min_similarity: 0.85,
      face_merge_similarity: 0.8,
      people_window_seconds: 60,
    });
    // Full merge similarity is shown as 100% and saved as 1; 100% means off.
    expect(sensitivityDraftFrom({ face_merge_similarity: 1 }).face_merge_pct).toBe(100);
    expect(sensitivityPayloadFrom({ ...draft, face_merge_pct: 100 }).face_merge_similarity).toBe(1);
    // 0.05% in the UI is 0.0005 as an API share, and 0.5% is 0.005.
    expect(sensitivityPayloadFrom({ ...draft, detection_min_size_pct: 0.05 }).detection_min_share).toBe(0.0005);
    expect(sensitivityPayloadFrom({ ...draft, detection_min_size_pct: 0.5 }).detection_min_share).toBe(0.005);
    expect(sensitivityDraftFrom({ detection_min_share: 0.0005 }).detection_min_size_pct).toBe(0.05);
    // Missing or zero values fall back to effective defaults.
    expect(sensitivityDraftFrom(undefined)).toEqual(SENSITIVITY_DEFAULTS);
    expect(
      sensitivityDraftFrom({
        motion_threshold: 0,
        motion_contour_area: 0,
        detection_min_share: 0,
        face_min_size: 0,
        face_merge_similarity: 0,
        people_window_seconds: 0,
      }),
    ).toEqual(SENSITIVITY_DEFAULTS);
    // A payload through draftFrom and payloadFrom is stable.
    const extras = {
      sensitivity: {
        motion_threshold: 55,
        motion_contour_area: 25,
        detection_min_share: 0.0075,
        detection_min_area: 250,
        face_min_size: 40,
        people_min_similarity: 0.75,
        face_merge_similarity: 0.8,
        people_window_seconds: 45,
      },
    };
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
    expect(clampSensitivityValue("face_min_size", 0)).toBe(8);
    expect(clampSensitivityValue("face_min_size", 999)).toBe(200);
    expect(clampSensitivityValue("face_min_size", 31.6)).toBe(32);
    expect(clampSensitivityValue("people_match_pct", 0)).toBe(50);
    expect(clampSensitivityValue("people_match_pct", 99)).toBe(95);
    expect(clampSensitivityValue("people_match_pct", 72.6)).toBe(73);
    expect(clampSensitivityValue("face_merge_pct", 0)).toBe(50);
    expect(clampSensitivityValue("face_merge_pct", 120)).toBe(100);
    expect(clampSensitivityValue("face_merge_pct", 72.6)).toBe(73);
    expect(clampSensitivityValue("people_window_seconds", 1)).toBe(5);
    expect(clampSensitivityValue("people_window_seconds", 999)).toBe(300);
    expect(clampSensitivityValue("people_window_seconds", 44.4)).toBe(44);
    // Payload clamps too, so a hand-edited draft cannot send invalid values.
    expect(
      sensitivityPayloadFrom({
        ...SENSITIVITY_DEFAULTS,
        motion_threshold: -1,
        motion_contour_area: 0,
        detection_min_size_pct: 99,
        detection_min_area: -20,
        face_min_size: 1,
        people_match_pct: 100,
        face_merge_pct: 100,
        people_window_seconds: 999,
      }),
    ).toEqual({
      motion_threshold: 1,
      motion_contour_area: 1,
      detection_min_share: 0.2,
      detection_min_area: 0,
      face_min_size: 8,
      people_min_similarity: 0.95,
      face_merge_similarity: 1,
      people_window_seconds: 300,
    });
  });

  it("recognises the sensitivity presets and falls back to Custom", () => {
    expect(SENSITIVITY_PRESETS.map((p) => [p.key, p.label, p.values])).toEqual([
      ["high", "High sensitivity", { motion_threshold: 20, motion_contour_area: 5, detection_min_size_pct: 0.05, detection_min_area: 0, ...PEOPLE_SENSITIVITY_DEFAULTS }],
      ["balanced", "Balanced", { motion_threshold: 30, motion_contour_area: 10, detection_min_size_pct: 0.1, detection_min_area: 0, ...PEOPLE_SENSITIVITY_DEFAULTS }],
      ["low", "Low sensitivity", { motion_threshold: 50, motion_contour_area: 40, detection_min_size_pct: 0.5, detection_min_area: 0, ...PEOPLE_SENSITIVITY_DEFAULTS }],
    ]);
    for (const preset of SENSITIVITY_PRESETS) {
      expect(sensitivityPresetKey(preset.values)).toBe(preset.key);
      expect(sensitivityPresetLabel(preset.values)).toBe(preset.label);
      expect(sensitivityPresetValues(preset.key)).toEqual(preset.values);
      // Returned values are copies, so editing a draft cannot mutate a preset.
      sensitivityPresetValues(preset.key).motion_threshold = 99;
      expect(preset.values.motion_threshold).not.toBe(99);
    }
    // People settings are independent of the motion presets.
    const withPeople = { ...SENSITIVITY_DEFAULTS, face_min_size: 40, people_match_pct: 80, face_merge_pct: 90, people_window_seconds: 60 };
    expect(sensitivityPresetKey(withPeople)).toBe("balanced");
    expect(sameSensitivity(SENSITIVITY_DEFAULTS, withPeople)).toBe(false);
    expect(sameSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, face_merge_pct: 90 })).toBe(false);
    expect(sameSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS })).toBe(true);
    const custom = { ...SENSITIVITY_DEFAULTS, detection_min_size_pct: 1.5 };
    expect(sensitivityPresetKey(custom)).toBe("custom");
    expect(sensitivityPresetLabel(custom)).toBe("Custom");
    expect(sameMotionSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, detection_min_area: 500 })).toBe(true);
    expect(sameMotionSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, face_min_size: 40 })).toBe(true);
    expect(sameMotionSensitivity(SENSITIVITY_DEFAULTS, { ...SENSITIVITY_DEFAULTS, motion_contour_area: 20 })).toBe(false);
  });

  it("cleans, validates and edits camera groups", () => {
    expect(
      cleanGroups({
        " Porch ": ["front", "drive", "front", "", 42],
        "": ["front"],
        empty: [],
        Gate: "front",
      }),
    ).toEqual({ Porch: ["front", "drive"] });
    expect(cleanGroups(null)).toEqual({});
    expect(cleanGroups(["front"])).toEqual({});
    const groups = { Porch: ["front", "drive"], Gate: ["drive"] };
    expect(sameGroups(groups, { Gate: ["drive"], Porch: ["drive", "front"] })).toBe(true);
    expect(sameGroups(groups, { Porch: ["front"], Gate: ["drive"] })).toBe(false);
    expect(sameGroups(groups, { Porch: ["front", "drive"] })).toBe(false);

    expect(validateGroupName("  ", groups)).toBe("Enter a group name.");
    expect(validateGroupName("porch", groups)).toBe("A group with this name already exists.");
    expect(validateGroupName("Hall", groups)).toBeUndefined();
    expect(validateGroupName("Porch", groups, "Porch")).toBeUndefined();
    expect(validateGroupName("Gate", groups, "Porch")).toBe("A group with this name already exists.");
    expect(validateGroupCameras([])).toBe("Choose at least one camera.");
    expect(validateGroupCameras(["front"])).toBeUndefined();

    const added = addGroup(groups, " Hall ", ["front"]);
    expect(added).toEqual({ Porch: ["front", "drive"], Gate: ["drive"], Hall: ["front"] });
    expect(added.Hall).not.toBe(groups.Gate);
    expect(removeGroup(added, "Gate")).toEqual({ Porch: ["front", "drive"], Hall: ["front"] });
    // Renaming keeps the group's position and cameras.
    expect(Object.keys(renameGroup(added, "Gate", "Side gate"))).toEqual(["Porch", "Side gate", "Hall"]);
    expect(renameGroup(added, "Gate", "Side gate")["Side gate"]).toEqual(["drive"]);
    expect(renameGroup(added, "Gate", "Gate")).toBe(added);
    const copied = copyGroups(groups);
    copied.Porch.push("gate");
    expect(groups.Porch).toEqual(["front", "drive"]);

    const draft = draftFrom({ people: true, groups: added }, typeKeys, cameras);
    const payload = payloadFrom(draft, typeKeys, cameras);
    expect(payload.people).toBe(true);
    expect(payload.groups).toEqual(added);
    payload.groups.Hall.push("drive");
    expect(draft.groups.Hall).toEqual(["front"]);
  });

  it("labels people counted on cameras and resolves their thumbnails", () => {
    expect(personDisplayName({ name: "  Alex " })).toBe("Alex");
    expect(personDisplayName({ name: "" })).toBe("Unknown");
    expect(personDisplayName({})).toBe("Unknown");
    expect(personThumbnail({ id: "p 1", thumbnail_url: "" })).toBe("/api/aerie/faces/p%201/thumbnail.jpg");
    expect(personThumbnail({ id: "p1", thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" })).toBe(
      "/api/aerie/faces/p1/thumbnail.jpg",
    );
    expect(peopleCountLabel(0)).toBe("0 people");
    expect(peopleCountLabel(1)).toBe("1 person");
    expect(peopleCountLabel(3)).toBe("3 people");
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

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearStoredLayouts,
  clearStreamingSettings,
  readAlertVideos,
  readAutoLiveView,
  readDefaultPlaybackRate,
  readWeekStartsOn,
  UI_PREFERENCE_KEYS,
  writeAlertVideos,
  writeAutoLiveView,
  writeDefaultPlaybackRate,
  writeWeekStartsOn,
} from "./uiPreferences";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("uiPreferences", () => {
  it("uses the default preferences when nothing is stored", () => {
    expect(readAutoLiveView()).toBe(true);
    expect(readAlertVideos()).toBe(true);
    expect(readDefaultPlaybackRate()).toBe(1);
    expect(readWeekStartsOn()).toBe(0);
  });

  it("round-trips values with JSON and falls back on invalid entries", () => {
    writeAutoLiveView(false);
    writeAlertVideos(false);
    writeDefaultPlaybackRate(8);
    writeWeekStartsOn(1);
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.autoLiveView)).toBe("false");
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.playbackRate)).toBe("8");
    expect(readAutoLiveView()).toBe(false);
    expect(readAlertVideos()).toBe(false);
    expect(readDefaultPlaybackRate()).toBe(8);
    expect(readWeekStartsOn()).toBe(1);

    localStorage.setItem("playbackRate", "3");
    expect(readDefaultPlaybackRate()).toBe(1);
    localStorage.setItem("weekStartsOn", '"Monday"');
    expect(readWeekStartsOn()).toBe(0);
    localStorage.setItem("autoLiveView", "not-json");
    expect(readAutoLiveView()).toBe(true);
  });

  it("clears stored layouts and streaming settings only", async () => {
    localStorage.setItem("cam0-draggable-layout", "1");
    localStorage.setItem("streaming-settings", "1");
    localStorage.setItem("autoLiveView", "true");
    expect(await clearStoredLayouts()).toBe(1);
    expect(localStorage.getItem("cam0-draggable-layout")).toBeNull();
    expect(localStorage.getItem("autoLiveView")).toBe("true");
    expect(await clearStreamingSettings()).toBe(1);
    expect(localStorage.getItem("streaming-settings")).toBeNull();
    expect(await clearStoredLayouts()).toBe(0);
  });
});

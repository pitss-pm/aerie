import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UiTab from "./UiTab";
import { UI_PREFERENCE_KEYS } from "../../lib/uiPreferences";
import { stubAntdEnvironment } from "../../test/helpers";

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  const combo = screen.getByLabelText(label);
  await user.click(combo);
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UiTab", () => {
  it("matches the general settings layout, labels and defaults", () => {
    render(<UiTab />);

    expect(screen.getByText("General Settings")).toBeInTheDocument();
    expect(screen.getByText("Live Dashboard")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Automatic Live View" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Play Alert Videos" })).toBeChecked();
    expect(
      screen.getByText(
        /Automatically switch to a camera's live view when activity is detected\. Disabling this option causes static camera images on the Live dashboard to only update once per minute\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /By default, recent alerts on the Live dashboard play as small looping videos\. Disable this option to only show a static image of recent alerts on this device\/browser\./,
      ),
    ).toBeInTheDocument();

    expect(screen.getByText("Stored Layouts")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The layout of cameras in a camera group can be dragged/resized. The positions are stored in your browser's local storage.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear All Layouts" })).toBeInTheDocument();
    expect(screen.getByText("Camera Group Streaming Settings")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear All Streaming Settings" })).toBeInTheDocument();

    expect(screen.getByText("Recordings Viewer")).toBeInTheDocument();
    expect(screen.getByLabelText("Default Playback Rate")).toBeInTheDocument();
    expect(screen.getByText("1x")).toBeInTheDocument();
    expect(screen.getByText("Calendar")).toBeInTheDocument();
    expect(screen.getByLabelText("First Weekday")).toBeInTheDocument();
    expect(screen.getByText("Sunday")).toBeInTheDocument();
  });

  it("persists toggles, playback rate and first weekday in localStorage and reloads them", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<UiTab />);

    await user.click(screen.getByRole("switch", { name: "Automatic Live View" }));
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.autoLiveView)).toBe("false");
    await user.click(screen.getByRole("switch", { name: "Play Alert Videos" }));
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.alertVideos)).toBe("false");

    await chooseOption(user, "Default Playback Rate", "2x");
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.playbackRate)).toBe("2");
    await chooseOption(user, "First Weekday", "Monday");
    expect(localStorage.getItem(UI_PREFERENCE_KEYS.weekStartsOn)).toBe("1");

    unmount();
    render(<UiTab />);
    expect(screen.getByRole("switch", { name: "Automatic Live View" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Play Alert Videos" })).not.toBeChecked();
    expect(screen.getByLabelText("Default Playback Rate")).toBeInTheDocument();
    expect(screen.getByText("2x")).toBeInTheDocument();
    expect(screen.getByText("Monday")).toBeInTheDocument();
  });

  it("clears stored layouts and streaming settings from localStorage", async () => {
    const user = userEvent.setup();
    localStorage.setItem("front-draggable-layout", JSON.stringify({ x: 1 }));
    localStorage.setItem("back-draggable-layout", JSON.stringify({ x: 2 }));
    localStorage.setItem("streaming-settings", JSON.stringify({ front: { quality: "high" } }));
    render(<UiTab />);

    await user.click(screen.getByRole("button", { name: "Clear All Layouts" }));
    expect(await screen.findByText("Cleared stored layouts (2).")).toBeInTheDocument();
    expect(localStorage.getItem("front-draggable-layout")).toBeNull();
    expect(localStorage.getItem("back-draggable-layout")).toBeNull();
    expect(localStorage.getItem("streaming-settings")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear All Streaming Settings" }));
    expect(await screen.findByText("Cleared streaming settings for all camera groups.")).toBeInTheDocument();
    expect(localStorage.getItem("streaming-settings")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear All Layouts" }));
    expect(await screen.findByText("No stored layouts found.")).toBeInTheDocument();
  });
});

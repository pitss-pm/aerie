import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import PlaybackPlayer from "./PlaybackPlayer";
import type { PlaybackPlayerHandle } from "./PlaybackPlayer";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { PLAYBACK_MUTED_KEY, PLAYBACK_RATE_KEY, timeOf, type Recording } from "../lib/playback";

const t0 = dayjs("2026-12-22 10:00:00").unix();
const rec: Recording = {
  id: "a",
  start_time: t0,
  end_time: t0 + 100,
  duration: 100,
  segment_size: 10,
  motion: 2,
  objects: 0,
};
const clip = { from: t0, to: t0 + 100 };
const playlist = `/vod/front/start/${t0.toFixed(3)}/end/${(t0 + 100).toFixed(3)}/master.m3u8`;

const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.style.overflow = "";
  if (originalCreate) URL.createObjectURL = originalCreate;
  else delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
  if (originalRevoke) URL.revokeObjectURL = originalRevoke;
  else delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
});

function renderPlayer(extra: Partial<Parameters<typeof PlaybackPlayer>[0]> = {}) {
  const ref = createRef<PlaybackPlayerHandle>();
  const props: Parameters<typeof PlaybackPlayer>[0] = {
    ref,
    camera: "front",
    clip,
    playlist,
    recordings: [rec],
    onTime: vi.fn(),
    onPlayNext: vi.fn(),
    ...extra,
  };
  render(<PlaybackPlayer {...props} />);
  return { ref, props, video: screen.getByLabelText("Recorded video") as HTMLVideoElement };
}

describe("PlaybackPlayer", () => {
  it("shows the empty state and disabled controls without a clip", () => {
    renderPlayer({ clip: null, playlist: null });

    expect(screen.getByText("Pick a recording or a range to watch.")).toBeInTheDocument();
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:00 / 0:00");
    expect(screen.getByText("--:--:--")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save snapshot" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download clip" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Play recording" })).toBeNull();
  });

  it("loads the playlist and plays, pauses and shows the time", () => {
    const { video, props } = renderPlayer();
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);

    expect(video.getAttribute("src")).toBe(playlist);
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:00 / 1:40");
    expect(screen.getByText(timeOf(t0))).toBeInTheDocument();
    expect(play).toHaveBeenCalled();

    // The big centre button appears while paused; the hook's autoplay did not
    // fire a play event in jsdom, so the player is paused.
    expect(screen.getByRole("button", { name: "Play recording" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Play recording" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(pause).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();

    // Time updates move the scrubber, the clock and the cursor callback.
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 30 });
    fireEvent.timeUpdate(video);
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:30 / 1:40");
    expect(screen.getByText(timeOf(t0 + 30))).toBeInTheDocument();
    expect(props.onTime).toHaveBeenLastCalledWith(t0 + 30);
  });

  it("changes playback speed and mute", () => {
    const { video } = renderPlayer();

    fireEvent.click(screen.getByRole("radio", { name: "2×" }));
    expect(video.playbackRate).toBe(2);
    fireEvent.click(screen.getByRole("radio", { name: "4×" }));
    expect(video.playbackRate).toBe(4);
    fireEvent.click(screen.getByRole("radio", { name: "0.5×" }));
    expect(video.playbackRate).toBe(0.5);
    fireEvent.click(screen.getByRole("radio", { name: "1×" }));
    expect(video.playbackRate).toBe(1);

    expect(video.muted).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(video.muted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(video.muted).toBe(true);
  });

  it("starts at the stored default playback rate from UI settings", () => {
    localStorage.setItem("playbackRate", "8");
    const { video } = renderPlayer();
    expect(video.playbackRate).toBe(8);
    expect(screen.getByRole("radio", { name: "8×" })).toBeChecked();
  });

  it("keeps Safari within its supported rates when Settings asks for more than 2x", () => {
    const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(safari);
    localStorage.setItem("playbackRate", "8");
    const first = renderPlayer();
    expect(first.video.playbackRate).toBe(1);
    expect(screen.getByRole("radio", { name: "1×" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: "8×" })).toBeNull();
    cleanup();

    localStorage.setItem("playbackRate", "2");
    const second = renderPlayer();
    expect(second.video.playbackRate).toBe(2);
    expect(screen.getByRole("radio", { name: "2×" })).toBeChecked();
  });

  it("falls through to the Settings default when a saved player rate is unsupported", () => {
    const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(safari);
    localStorage.setItem(PLAYBACK_RATE_KEY, "16");
    localStorage.setItem("playbackRate", "2");
    const fallback = renderPlayer();
    expect(fallback.video.playbackRate).toBe(2);
    expect(screen.getByRole("radio", { name: "2×" })).toBeChecked();
    cleanup();

    // A valid saved player rate still wins over the Settings default.
    localStorage.setItem(PLAYBACK_RATE_KEY, "0.5");
    localStorage.setItem("playbackRate", "2");
    const saved = renderPlayer();
    expect(saved.video.playbackRate).toBe(0.5);
    expect(screen.getByRole("radio", { name: "0.5×" })).toBeChecked();
  });

  it("skips back and forward ten seconds", () => {
    const { video } = renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Skip forward 10 seconds" }));
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:10 / 1:40");
    fireEvent.click(screen.getByRole("button", { name: "Skip forward 10 seconds" }));
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:20 / 1:40");
    fireEvent.click(screen.getByRole("button", { name: "Skip back 10 seconds" }));
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:10 / 1:40");
    // The slider seeks too.
    fireEvent.change(screen.getByLabelText("Seek within the recording"), { target: { value: "60" } });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("1:00 / 1:40");
    expect(video).toBeInTheDocument();
  });

  it("expands and collapses the player", () => {
    const { video } = renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Expand player" }));
    const root = video.closest("[data-expanded]");
    expect(root).toHaveAttribute("data-expanded", "true");
    expect(screen.getByRole("button", { name: /Exit fullscreen/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Collapse player" }));
    expect(root).not.toHaveAttribute("data-expanded");
  });

  it("reloads the recording on demand", () => {
    renderPlayer();
    const load = vi.mocked(HTMLMediaElement.prototype.load);
    load.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Reload the recording" }));
    expect(load).toHaveBeenCalled();
  });

  it("shows the ended state with replay and the next recording", () => {
    const next: Recording = { ...rec, id: "b", start_time: t0 + 200, end_time: t0 + 300 };
    const { video, props } = renderPlayer({ recordings: [rec, next] });

    fireEvent.ended(video);
    expect(screen.getByText("Recording ended")).toBeInTheDocument();
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("1:40 / 1:40");
    fireEvent.click(screen.getByRole("button", { name: "Next recording" }));
    expect(props.onPlayNext).toHaveBeenCalledWith(next);

    fireEvent.click(screen.getByRole("button", { name: /Replay/ }));
    expect(screen.queryByText("Recording ended")).toBeNull();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:00 / 1:40");
  });

  it("seeks inside the loaded clip by wall clock time", () => {
    const later: Recording = { ...rec, id: "b", start_time: t0 + 300, end_time: t0 + 400 };
    const wide = { from: t0, to: t0 + 400 };
    const widePlaylist = `/vod/front/start/${t0.toFixed(3)}/end/${(t0 + 400).toFixed(3)}/master.m3u8`;
    const { ref, video, props } = renderPlayer({ clip: wide, playlist: widePlaylist, recordings: [rec, later] });

    act(() => {
      expect(ref.current?.seekToWall(t0 - 5)).toBe(false);
      expect(ref.current?.seekToWall(t0 + 150)).toBe(false); // in the gap
      expect(ref.current?.seekToWall(t0 + 30)).toBe(true);
    });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:30 / 3:20");
    act(() => {
      fireEvent.loadedMetadata(video);
    });
    expect(vi.mocked(HTMLMediaElement.prototype.play)).toHaveBeenCalled();
    expect(props.onTime).toBeDefined();
  });

  it("saves the current frame as a snapshot", async () => {
    const blob = new Blob(["jpeg"], { type: "image/jpeg" });
    const fetchMock = stubFetch(
      () => ({ ok: true, status: 200, statusText: "OK", blob: async () => blob }) as unknown as Response,
    );
    const create = vi.fn(() => "blob:snapshot");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Save snapshot" }));

    expect(await screen.findByText("Snapshot saved.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`/api/front/recordings/${t0.toFixed(3)}/snapshot.jpg`, {
      credentials: "same-origin",
    });
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalled();
  });

  it("shows why a snapshot failed", async () => {
    stubFetch(() => jsonResponse({ message: "No frame could be decoded." }, 404, "Not Found"));
    renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Save snapshot" }));

    expect(await screen.findByText("The snapshot could not be saved")).toBeInTheDocument();
    expect(screen.getByText("No frame could be decoded.")).toBeInTheDocument();
  });

  it("shows the playback error with a retry", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
    stubFetch(() => {
      throw new Error("unexpected request");
    });
    renderPlayer();

    expect(await screen.findByText("The recording cannot be played")).toBeInTheDocument();
    expect(screen.getByText("This browser cannot play HLS.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("This browser cannot play HLS.")).toBeInTheDocument());
  });

  it("plays, seeks, mutes and expands from the keyboard", () => {
    const { video } = renderPlayer();
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear();

    fireEvent.keyDown(document.body, { key: " " });
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(play).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pause" })).toHaveAttribute("aria-keyshortcuts", "Space");

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:10 / 1:40");
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:20 / 1:40");
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:10 / 1:40");
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:11 / 1:40");
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:09 / 1:40");

    expect(video.muted).toBe(true);
    fireEvent.keyDown(document.body, { key: "m" });
    expect(video.muted).toBe(false);
    expect(screen.getByRole("button", { name: "Mute" })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "m" });
    expect(video.muted).toBe(true);

    fireEvent.keyDown(document.body, { key: "f" });
    const root = video.closest("[data-expanded]");
    expect(root).toHaveAttribute("data-expanded", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(root).not.toHaveAttribute("data-expanded");

    fireEvent.keyDown(document.body, { key: "f" });
    expect(root).toHaveAttribute("data-expanded", "true");
    fireEvent.keyDown(document.body, { key: "f" });
    expect(root).not.toHaveAttribute("data-expanded");

    // Tooltips and buttons expose the shortcut hints.
    expect(screen.getByRole("button", { name: "Skip forward 10 seconds" })).toHaveAttribute(
      "aria-keyshortcuts",
      "ArrowRight",
    );
    expect(screen.getByRole("button", { name: "Skip back 1 second" })).toHaveAttribute(
      "aria-keyshortcuts",
      "ArrowDown",
    );
    expect(screen.getByRole("button", { name: "Expand player" })).toHaveAttribute("aria-keyshortcuts", "F");
    expect(screen.getByText(/Space play\/pause/)).toBeInTheDocument();
  });

  it("does not take over keys while typing or without a clip", () => {
    renderPlayer({ clip: null, playlist: null });
    fireEvent.keyDown(document.body, { key: " " });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:00 / 0:00");
    cleanup();

    const { video } = renderPlayer();
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: " " });
    fireEvent.keyDown(input, { key: "ArrowRight" });
    fireEvent.keyDown(input, { key: "m" });
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("0:00 / 1:40");
    expect(video.muted).toBe(true);
    input.remove();
  });

  it("defers the seek while dragging the scrubber and commits once on release", () => {
    const { video } = renderPlayer();
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    let sets: number[] = [];
    let value = 0;
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => value,
      set: (v: number) => {
        value = v;
        sets.push(v);
      },
    });
    // Start playing so the drag also pauses and resumes playback.
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const range = screen.getByLabelText("Seek within the recording");
    pause.mockClear();
    play.mockClear();

    fireEvent.pointerDown(range);
    expect(pause).toHaveBeenCalled();
    sets = [];
    fireEvent.change(range, { target: { value: "20" } });
    fireEvent.change(range, { target: { value: "40" } });
    fireEvent.change(range, { target: { value: "60" } });
    // No HLS seek while dragging; the target time is shown instead.
    expect(sets).toEqual([]);
    const overlay = screen.getByTestId("scrub-overlay");
    expect(overlay).toHaveTextContent(timeOf(t0 + 60));
    expect(overlay).toHaveTextContent("Release to seek");
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("1:00 / 1:40");

    fireEvent.pointerUp(range);
    expect(sets).toEqual([60]);
    expect(screen.queryByTestId("scrub-overlay")).toBeNull();
    expect(screen.getByLabelText("Playback time")).toHaveTextContent("1:00 / 1:40");
    expect(play).toHaveBeenCalled();
  });

  it("remembers the speed and mute across remounts and a player reload", () => {
    const first = renderPlayer();
    expect(screen.getByRole("radio", { name: "8×" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "16×" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "8×" }));
    expect(first.video.playbackRate).toBe(8);
    fireEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(first.video.muted).toBe(false);
    expect(localStorage.getItem(PLAYBACK_RATE_KEY)).toBe("8");
    expect(localStorage.getItem(PLAYBACK_MUTED_KEY)).toBe("false");

    cleanup();
    const second = renderPlayer();
    expect(second.video.playbackRate).toBe(8);
    expect(second.video.muted).toBe(false);

    // Reloading the recording puts the saved settings back on the element.
    second.video.playbackRate = 0.5;
    second.video.muted = true;
    fireEvent.click(screen.getByRole("button", { name: "Reload the recording" }));
    expect(second.video.playbackRate).toBe(8);
    expect(second.video.muted).toBe(false);
  });

  it("expands as an accessible dialog, locks scroll and restores focus", () => {
    const { video } = renderPlayer();
    const toggle = screen.getByRole("button", { name: "Expand player" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    toggle.focus();

    fireEvent.click(toggle);
    const root = video.closest("[data-expanded]") as HTMLElement;
    expect(root).toHaveAttribute("data-expanded", "true");
    expect(root).toHaveAttribute("role", "dialog");
    expect(root).toHaveAttribute("aria-modal", "true");
    expect(root).toHaveAttribute("aria-label", "Fullscreen player");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(root);
    const collapse = screen.getByRole("button", { name: "Collapse player" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: /Exit fullscreen/ }));
    expect(root).not.toHaveAttribute("data-expanded");
    expect(root).not.toHaveAttribute("role");
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Expand player" }));
  });

  it("requests browser fullscreen and closes when the browser leaves it", () => {
    const request = vi.fn(function (this: HTMLElement) {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: this });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const exit = vi.fn(() => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, "requestFullscreen", { configurable: true, writable: true, value: request });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, writable: true, value: exit });
    try {
      const { video } = renderPlayer();
      fireEvent.click(screen.getByRole("button", { name: "Expand player" }));
      const root = video.closest("[data-expanded]") as HTMLElement;
      expect(request).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute("data-expanded", "true");
      expect(root).toHaveAttribute("data-browser-fullscreen", "true");

      // Leaving browser fullscreen (for example with the browser's Escape) closes the player.
      act(() => {
        Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(video.closest("[data-expanded]")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Expand player" }));
      fireEvent.click(screen.getByRole("button", { name: /Exit fullscreen/ }));
      expect(exit).toHaveBeenCalled();
      expect(video.closest("[data-expanded]")).toBeNull();
    } finally {
      delete proto.requestFullscreen;
      delete (document as unknown as Record<string, unknown>).exitFullscreen;
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
    }
  });

  it("downloads the clip as an MP4 and reports failures", async () => {
    const blob = new Blob(["mp4"], { type: "video/mp4" });
    const fetchMock = stubFetch(() => ({
      ok: true,
      status: 200,
      statusText: "OK",
      blob: async () => blob,
    }) as unknown as Response);
    const create = vi.fn(() => "blob:clip");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPlayer();

    fireEvent.click(screen.getByRole("button", { name: "Download clip" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/front/start/${t0.toFixed(3)}/end/${(t0 + 100).toFixed(3)}/clip.mp4`,
        { credentials: "same-origin" },
      ),
    );
    await waitFor(() => expect(create).toHaveBeenCalledWith(blob));
    expect(click).toHaveBeenCalledTimes(1);

    cleanup();
    stubFetch(() => jsonResponse({ message: "No recordings found." }, 404, "Not Found"));
    renderPlayer();
    fireEvent.click(screen.getByRole("button", { name: "Download clip" }));
    expect(await screen.findByText("The clip could not be downloaded")).toBeInTheDocument();
    expect(screen.getByText("No recordings found.")).toBeInTheDocument();
  });

  it("shows a buffering spinner after the video waits for three seconds", () => {
    vi.useFakeTimers();
    const { video } = renderPlayer();
    act(() => {
      video.dispatchEvent(new Event("waiting"));
      vi.advanceTimersByTime(2999);
    });
    expect(screen.queryByText("Buffering…")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText("Buffering…")).toBeInTheDocument();
    act(() => {
      video.dispatchEvent(new Event("playing"));
    });
    expect(screen.queryByText("Buffering…")).toBeNull();
  });

  it("explains when there is no later recording and follows a next-day one", () => {
    const { video, props } = renderPlayer({ recordings: [rec] });
    fireEvent.ended(video);
    expect(screen.getByText("Recording ended")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next recording" })).toBeNull();
    expect(screen.getByText("No later recordings.")).toBeInTheDocument();

    cleanup();
    const tomorrow: Recording = { ...rec, id: "tomorrow", start_time: t0 + 86400, end_time: t0 + 86400 + 60 };
    const second = renderPlayer({ recordings: [rec], nextAfter: tomorrow, nextChecked: true });
    fireEvent.ended(second.video);
    fireEvent.click(screen.getByRole("button", { name: "Next recording" }));
    expect(second.props.onPlayNext).toHaveBeenCalledWith(tomorrow);
    void props;
  });

  it("formats the wall clock and range in 12 hour time from the config", () => {
    const { video } = renderPlayer({ clock: { hour12: true } });
    expect(screen.getByText("10:00:00 AM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand player" }));
    expect(screen.getByText("front · 10:00:00 AM – 10:01:40 AM")).toBeInTheDocument();
    expect(video).toBeInTheDocument();
  });
});

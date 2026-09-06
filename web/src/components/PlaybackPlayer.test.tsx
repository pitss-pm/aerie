import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import dayjs from "dayjs";
import PlaybackPlayer from "./PlaybackPlayer";
import type { PlaybackPlayerHandle } from "./PlaybackPlayer";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { timeOf, type Recording } from "../lib/playback";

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
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
});

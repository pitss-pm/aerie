import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Faces from "./Faces";
import type { FaceDetail, FaceRecording, PersonSummary } from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const SEC = NOW / 1000;

const alex: PersonSummary = {
  id: "p1",
  name: "Alex",
  known: true,
  face_count: 12,
  event_count: 5,
  first_seen: SEC - 3 * 86400,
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

function recording(partial: Partial<FaceRecording> & { event_id: string }): FaceRecording {
  return {
    camera: "front_yard",
    start_time: SEC - 600,
    end_time: SEC - 582,
    score: 0.87,
    label: "person",
    thumbnail_url: `/api/aerie/events/${partial.event_id}/thumbnail.jpg`,
    snapshot_url: `/api/aerie/events/${partial.event_id}/snapshot.jpg`,
    clip_url: `/api/aerie/events/${partial.event_id}/clip.mp4`,
    vod_url: "",
    ...partial,
  };
}

const baseDetail: FaceDetail = {
  person: alex,
  live: [
    {
      camera: "front_yard",
      last_seen: SEC - 20,
      event_id: "ev-live",
      thumbnail_url: "/api/aerie/events/ev-live/thumbnail.jpg",
    },
  ],
  recordings: [
    recording({ event_id: "ev-old", camera: "drive", start_time: SEC - 86400, end_time: SEC - 86400 + 42, score: 0.91 }),
    recording({ event_id: "ev-new", camera: "front_yard", start_time: SEC - 600, end_time: SEC - 582, score: 0.87 }),
  ],
};

type State = {
  detail?: FaceDetail;
  detailStatus: number;
  detailMessage: string;
  detailGets: number;
  holdDetail?: Promise<void>;
};

function makeState(overrides: Partial<State> = {}): State {
  return {
    detail: baseDetail,
    detailStatus: 200,
    detailMessage: "person backend down",
    detailGets: 0,
    ...overrides,
  };
}

function mockApi(state: State) {
  return stubFetch(async (url) => {
    if (url === "/api/config") return jsonResponse({});
    const match = /^\/api\/aerie\/faces\/([^/?]+)$/.exec(url);
    if (match) {
      state.detailGets += 1;
      if (state.holdDetail) await state.holdDetail;
      if (state.detailStatus !== 200) {
        return jsonResponse({ message: state.detailMessage }, state.detailStatus, "Error");
      }
      if (!state.detail) return jsonResponse({ message: "Person not found." }, 404, "Not Found");
      return jsonResponse(state.detail);
    }
    throw new Error(`unexpected request ${url}`);
  });
}

function renderPerson(id = "p1") {
  return render(
    <MemoryRouter initialEntries={[`/faces?person=${id}`]}>
      <Routes>
        <Route path="/faces" element={<Faces />} />
        <Route path="/faces/:personId" element={<Faces />} />
        <Route path="*" element={<div>Other route</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  stubAntdEnvironment();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Face search person view", () => {
  it("shows loading, the person header, live streams above recordings and an honest live fallback", async () => {
    const state = makeState();
    let release: () => void = () => {};
    state.holdDetail = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockApi(state);
    renderPerson();

    expect(screen.getByText("Loading person…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Back to library/ })).toBeInTheDocument();
    expect(document.title).toBe("Faces - Aerie");
    release();

    expect(await screen.findByRole("heading", { level: 1, name: "Alex" })).toBeInTheDocument();
    expect(screen.getByText("Known", { selector: ".faces-badge" })).toBeInTheDocument();
    const stats = screen.getByText("Faces", { selector: "dt" }).closest("dl") as HTMLElement;
    expect(within(stats).getByText("12")).toBeInTheDocument();
    expect(within(stats).getByText("5")).toBeInTheDocument();
    expect(screen.getByText("Front Yard", { selector: ".faces-cam-chip" })).toBeInTheDocument();
    expect(screen.getByText("Drive", { selector: ".faces-cam-chip" })).toBeInTheDocument();

    const liveSection = screen.getByRole("region", { name: "Live streams" });
    const recordingsSection = screen.getByRole("region", { name: "Recordings" });
    // Live streams come before recordings in the page.
    expect(liveSection.compareDocumentPosition(recordingsSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(liveSection).getByText("1 camera live now")).toBeInTheDocument();

    const tile = within(liveSection).getByRole("article", { name: "Live on Front Yard" });
    expect(within(tile).getByText("Live now")).toBeInTheDocument();
    expect(within(tile).getByText("Last seen just now")).toBeInTheDocument();
    expect(within(tile).getByRole("link", { name: "Open in Live" })).toHaveAttribute("href", "/?camera=front_yard");

    // jsdom has no MSE, so the tile falls back honestly with the thumbnail still visible.
    expect(await within(tile).findByText("Live video is not available here")).toBeInTheDocument();
    expect(within(tile).getByText(/Live video is not supported in this browser/)).toBeInTheDocument();
    const fallbackImg = tile.querySelector(".faces-live-fallback-img") as HTMLImageElement;
    expect(fallbackImg).toHaveAttribute("src", "/api/aerie/events/ev-live/thumbnail.jpg");
  });

  it("shows the not-live state when no camera currently sees the person", async () => {
    const state = makeState({ detail: { ...baseDetail, live: [] } });
    mockApi(state);
    renderPerson();
    expect(await screen.findByRole("heading", { level: 1, name: "Alex" })).toBeInTheDocument();
    expect(screen.getByText("Not currently seen on any camera")).toBeInTheDocument();
    expect(
      screen.getByText("A camera shows this person live while a face is matched within the count window."),
    ).toBeInTheDocument();
    expect(screen.getByText("Not live")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /Live on/ })).not.toBeInTheDocument();
  });

  it("lists recordings newest first with metadata and working links", async () => {
    const state = makeState();
    mockApi(state);
    renderPerson();
    await screen.findByRole("heading", { level: 1, name: "Alex" });

    const list = screen.getByRole("list", { name: "Face recordings" });
    const cards = within(list).getAllByRole("article");
    expect(cards).toHaveLength(2);
    // The API sent the older Drive recording first; the page sorts newest first.
    expect(within(cards[0]).getByRole("heading", { name: "Front Yard" })).toBeInTheDocument();
    expect(within(cards[1]).getByRole("heading", { name: "Drive" })).toBeInTheDocument();
    expect(screen.getByText("2 recordings")).toBeInTheDocument();

    const newest = cards[0];
    expect(within(newest).getByText("18s")).toBeInTheDocument();
    expect(within(newest).getByText("Face match 87%")).toBeInTheDocument();
    expect(within(newest).getByText("person", { selector: ".faces-recording-label" })).toBeInTheDocument();
    const download = within(newest).getByRole("link", { name: /Download clip/ });
    expect(download).toHaveAttribute("href", "/api/aerie/events/ev-new/clip.mp4");
    expect(download).toHaveAttribute("download");
    const snapshot = within(newest).getByRole("link", { name: /Snapshot/ });
    expect(snapshot).toHaveAttribute("href", "/api/aerie/events/ev-new/snapshot.jpg");
    expect(snapshot).toHaveAttribute("target", "_blank");
    const playback = within(newest).getByRole("link", { name: /Open in Playback/ });
    expect(playback.getAttribute("href")).toMatch(
      /^#\/playback\?camera=front_yard&day=\d{4}-\d{2}-\d{2}&at=\d+$/,
    );
    const event = within(newest).getByRole("link", { name: /Open event/ });
    expect(event).toHaveAttribute("href", "/events?event=ev-new");
    expect(within(newest).getByRole("button", { name: /Play clip/ })).toBeEnabled();
    const thumb = newest.querySelector(".faces-recording-thumb") as HTMLImageElement;
    expect(thumb).toHaveAttribute("src", "/api/aerie/events/ev-new/thumbnail.jpg");

    expect(within(cards[1]).getByText("42s")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Face match 91%")).toBeInTheDocument();
  });

  it("shows an honest empty state when the person has no recordings", async () => {
    const state = makeState({ detail: { ...baseDetail, recordings: [] } });
    mockApi(state);
    renderPerson();
    expect(await screen.findByText("No recordings of this person yet")).toBeInTheDocument();
    expect(screen.getByText("0 recordings")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Face recordings" })).not.toBeInTheDocument();
  });

  it("plays an MP4 clip in a modal and closes it", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderPerson();
    await screen.findByRole("heading", { level: 1, name: "Alex" });

    const newest = within(screen.getByRole("list", { name: "Face recordings" })).getAllByRole("article")[0];
    await user.click(within(newest).getByRole("button", { name: /Play clip/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Clip · Front Yard")).toBeInTheDocument();
    const video = dialog.querySelector('video[data-clip-player="mp4"]') as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", "/api/aerie/events/ev-new/clip.mp4");
    expect(video).toHaveAttribute("poster", "/api/aerie/events/ev-new/snapshot.jpg");
    expect(video).toHaveAttribute("controls");

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("falls back from VOD to the MP4 stream with a warning when HLS cannot start", async () => {
    const user = userEvent.setup();
    const withVod: FaceDetail = {
      ...baseDetail,
      recordings: [
        recording({
          event_id: "ev-vod",
          vod_url: "/vod/front_yard/start/1.000/end/20.000/index.m3u8",
        }),
      ],
    };
    const state = makeState({ detail: withVod });
    mockApi(state);
    renderPerson();
    await screen.findByRole("heading", { level: 1, name: "Alex" });

    await user.click(screen.getByRole("button", { name: /Play clip/ }));
    const dialog = await screen.findByRole("dialog");
    // jsdom lacks MSE and native HLS, so the player reports the failure and drops to MP4.
    expect(await within(dialog).findByText("Seekable playback is not available for this clip.")).toBeInTheDocument();
    const video = dialog.querySelector('video[data-clip-player="mp4"]') as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", "/api/aerie/events/ev-vod/clip.mp4");
  });

  it("disables Play clip and explains when a recording has no video URLs", async () => {
    const user = userEvent.setup();
    const state = makeState({
      detail: {
        ...baseDetail,
        recordings: [recording({ event_id: "ev-noclip", clip_url: "", vod_url: "", snapshot_url: "" })],
      },
    });
    mockApi(state);
    renderPerson();
    await screen.findByRole("heading", { level: 1, name: "Alex" });

    const card = within(screen.getByRole("list", { name: "Face recordings" })).getAllByRole("article")[0];
    expect(within(card).getByRole("button", { name: /Play clip/ })).toBeDisabled();
    expect(within(card).queryByRole("link", { name: /Download clip/ })).not.toBeInTheDocument();
    // Snapshot falls back to the recording thumbnail when no snapshot URL was given.
    const snapshot = within(card).getByRole("link", { name: /Snapshot/ });
    expect(snapshot).toHaveAttribute("href", "/api/aerie/events/ev-noclip/thumbnail.jpg");
    // The disabled Play button explains why without opening a dialog.
    await user.click(within(card).getByRole("button", { name: /Play clip/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows an unknown cluster header and thumbnail fallback", async () => {
    const state = makeState({
      detail: { person: unknown, live: [], recordings: [] },
    });
    mockApi(state);
    renderPerson("c1");
    expect(await screen.findByRole("heading", { level: 1, name: "Unknown" })).toBeInTheDocument();
    expect(screen.getByText("Unknown", { selector: ".faces-badge" })).toBeInTheDocument();
    // The header thumbnail uses the face thumbnail endpoint and falls back to an icon on error.
    const img = screen.getByRole("img", { name: "Unknown face" });
    expect(img).toHaveAttribute("src", "/api/aerie/faces/c1/thumbnail.jpg");
  });

  it("shows an honest error with Try again and recovers", async () => {
    const user = userEvent.setup();
    const state = makeState({ detailStatus: 500 });
    mockApi(state);
    renderPerson();

    expect(await screen.findByText("This person could not be read")).toBeInTheDocument();
    expect(screen.getByText("person backend down")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "Alex" })).not.toBeInTheDocument();

    state.detailStatus = 200;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Alex" })).toBeInTheDocument();
    expect(screen.queryByText("This person could not be read")).not.toBeInTheDocument();
    expect(state.detailGets).toBe(2);
  });

  it("handles a missing person (404) honestly and can go back to the library", async () => {
    const user = userEvent.setup();
    const state = makeState({ detailStatus: 404, detailMessage: "Person not found." });
    mockApi(state);
    const { unmount } = renderPerson("missing");
    expect(await screen.findByText("This person could not be read")).toBeInTheDocument();
    expect(screen.getByText("Person not found.")).toBeInTheDocument();
    unmount();

    // Back to the library needs the list endpoint; mount with one that answers it.
    stubFetch(async (url) => {
      if (url === "/api/config") return jsonResponse({});
      if (url === "/api/aerie/faces") return jsonResponse({ people: [alex, unknown] });
      return jsonResponse({ message: "Person not found." }, 404, "Not Found");
    });
    renderPerson("missing");
    await screen.findByText("This person could not be read");
    await user.click(screen.getByRole("button", { name: /Back to library/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Face library" })).toBeInTheDocument();
    expect(await screen.findByRole("article", { name: "Person Alex" })).toBeInTheDocument();
  });
});

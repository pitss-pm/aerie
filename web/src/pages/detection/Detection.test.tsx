import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Detection from "./Detection";
import { localDayKey } from "./model";
import type {
  DetectionEvent,
  DetectionOverview,
  DetectionSettings,
  EventSummaryGroup,
  ExtrasData,
  PeopleData,
} from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const SEC = NOW / 1000;
const TODAY = localDayKey(NOW);

function makeEvent(partial: Partial<DetectionEvent> & { id: string }): DetectionEvent {
  return {
    camera: "front_yard",
    label: "person",
    start_time: SEC - 30,
    end_time: null,
    score: 0.92,
    top_score: 0.95,
    stationary: false,
    box: [10, 20, 100, 120],
    zones: [],
    entered_zones: [],
    has_clip: true,
    has_snapshot: true,
    ...partial,
  };
}

const EVENTS: DetectionEvent[] = [
  makeEvent({ id: "e1", camera: "front_yard", label: "person", start_time: SEC - 30, score: 0.92 }),
  makeEvent({
    id: "e2",
    camera: "drive",
    label: "motion",
    start_time: SEC - 125,
    end_time: SEC - 100,
    score: 0.71,
  }),
];

const SUMMARY: EventSummaryGroup[] = [
  { camera: "front_yard", label: "person", day: TODAY, count: 4 },
  { camera: "drive", label: "motion", day: TODAY, count: 2 },
  { camera: "drive", label: "motion", day: "2026-12-21", count: 3 },
];

type State = {
  settings: DetectionSettings;
  settingsStatus: number;
  settingsMessage: string;
  labels: string[];
  labelsStatus: number;
  events: DetectionEvent[];
  eventsStatus: number;
  eventsMessage: string;
  total: number;
  summary: EventSummaryGroup[];
  summaryStatus: number;
  overview: DetectionOverview | null;
  people: PeopleData;
  peopleStatus: number;
  peopleMessage: string;
  peopleGets: number;
  requests: { method: string; url: string; body?: unknown }[];
};

function makeState(overrides: Partial<State> = {}): State {
  return {
    settings: {
      extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: {} },
      cameras: [{ name: "front_yard" }, { name: "drive" }],
      persistent: true,
    },
    settingsStatus: 200,
    settingsMessage: "settings down",
    labels: ["person", "car"],
    labelsStatus: 200,
    events: EVENTS,
    eventsStatus: 200,
    eventsMessage: "events backend down",
    total: 7,
    summary: SUMMARY,
    summaryStatus: 200,
    overview: {
      cameras: [
        { name: "front_yard", motion: true },
        { name: "drive", motion: false },
      ],
    },
    people: { enabled: false, cameras: {}, groups: {} },
    peopleStatus: 200,
    peopleMessage: "people backend down",
    peopleGets: 0,
    requests: [],
    ...overrides,
  };
}

function mockApi(state: State) {
  return stubFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? JSON.parse(String(init.body)) : undefined;
    if (method !== "GET") state.requests.push({ method, url, body });
    if (url === "/api/aerie/settings" && method === "GET") {
      if (state.settingsStatus !== 200) {
        return jsonResponse({ message: state.settingsMessage }, state.settingsStatus, "Error");
      }
      return jsonResponse(state.settings);
    }
    if (url === "/api/aerie/settings/extras" && method === "PUT") {
      state.settings = { ...state.settings, extras: body as ExtrasData };
      return jsonResponse({ success: true });
    }
    if (url === "/api/labels") {
      if (state.labelsStatus !== 200) {
        return jsonResponse({ message: "Label listing is not available" }, state.labelsStatus, "Error");
      }
      return jsonResponse(state.labels);
    }
    if (url.startsWith("/api/events/summary")) {
      if (state.summaryStatus !== 200) {
        return jsonResponse({ message: "summary down" }, state.summaryStatus, "Error");
      }
      return jsonResponse(state.summary);
    }
    if (url.startsWith("/api/events?limit=")) {
      if (state.eventsStatus !== 200) {
        return jsonResponse({ message: state.eventsMessage }, state.eventsStatus, "Error");
      }
      return jsonResponse(state.events, 200, "OK", { "X-Total-Count": String(state.total) });
    }
    if (url === "/api/aerie/overview") {
      return jsonResponse(state.overview ?? { cameras: [] });
    }
    if (url === "/api/aerie/people" && method === "GET") {
      state.peopleGets += 1;
      if (state.peopleStatus !== 200) {
        return jsonResponse({ message: state.peopleMessage }, state.peopleStatus, "Error");
      }
      return jsonResponse(state.people);
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
}

function renderDetection(strict = false) {
  const tree = (
    <MemoryRouter initialEntries={["/detection"]}>
      <Routes>
        <Route path="/detection" element={<Detection />} />
        <Route path="/events" element={<div>Events destination</div>} />
        <Route path="/settings" element={<div>Settings destination</div>} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

function imageUrls(node: ParentNode) {
  return [...node.querySelectorAll("img")].map((img) => img.getAttribute("src"));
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

describe("Detection page", () => {
  it("renders the control center with live activity and a StrictMode-safe title", async () => {
    const state = makeState();
    mockApi(state);
    const { unmount } = renderDetection(true);

    expect(document.title).toBe("Detection - Aerie");
    expect(await screen.findByRole("switch", { name: "Enable detection" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Detection" })).toBeInTheDocument();
    expect(document.title).toBe("Detection - Aerie");

    // Summary tiles reflect saved draft values and the real activity data.
    const tiles = screen.getByRole("group", { name: "Detection summary" });
    expect(within(tiles).getByText("Active")).toBeInTheDocument();
    expect(within(tiles).getByText("Detection master switch")).toBeInTheDocument();
    expect(within(tiles).getByText("6")).toBeInTheDocument();
    expect(within(tiles).getByText("events today")).toBeInTheDocument();
    expect(within(tiles).getByText("3 of 3")).toBeInTheDocument();
    expect(within(tiles).getByText("2 of 2")).toBeInTheDocument();

    // Pipeline flow with every stage lit.
    const pipeline = screen.getByRole("list", { name: "Detection pipeline stages" });
    for (const name of ["Camera frames", "Motion", "Detection types", "Tracking", "Events"]) {
      expect(within(pipeline).getByText(name)).toBeInTheDocument();
    }
    expect(within(pipeline).getByText("2 of 2 analysing")).toBeInTheDocument();
    expect(within(pipeline).getByText("3 of 3 types enabled")).toBeInTheDocument();
    expect(screen.getByText("Live flow")).toBeInTheDocument();
    expect(
      screen.getByText("Objects flow from camera frames through motion and the enabled types to tracks and kept events."),
    ).toBeInTheDocument();

    // Recent detections feed, thumbnails, score and ongoing marker.
    const feed = await screen.findByRole("list", { name: "Recent detections" });
    expect(screen.getByText("7 kept · 2 shown · last 30s ago")).toBeInTheDocument();
    const rows = within(feed).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Person")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Front Yard")).toBeInTheDocument();
    expect(within(rows[0]).getByText("30s ago")).toBeInTheDocument();
    expect(within(rows[0]).getByText("92%")).toBeInTheDocument();
    expect(within(rows[0]).getByText("ongoing")).toBeInTheDocument();
    expect(imageUrls(rows[0])).toEqual(["/api/events/e1/thumbnail.jpg"]);
    expect(within(rows[1]).getByText("Motion")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Drive")).toBeInTheDocument();
    expect(within(rows[1]).getByText("2m ago")).toBeInTheDocument();
    expect(within(rows[1]).getByText("71%")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("ongoing")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View all events/ })).toHaveAttribute("href", "/events");

    // Label mix uses the grouped summary.
    const mix = screen.getByRole("list", { name: "Events by label" });
    const mixRows = within(mix).getAllByRole("listitem");
    expect(mixRows).toHaveLength(2);
    expect(within(mixRows[0]).getByText("Motion")).toBeInTheDocument();
    expect(within(mixRows[0]).getByText("5")).toBeInTheDocument();
    expect(within(mixRows[1]).getByText("Person")).toBeInTheDocument();
    expect(within(mixRows[1]).getByText("4")).toBeInTheDocument();
    expect(screen.getByText("Across kept events")).toBeInTheDocument();

    // Controls: labels, sensitivity, types, stages and cameras with clear accessible names.
    expect(screen.getByRole("heading", { level: 2, name: "Sensitivity" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Detection types" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Detection stages" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Detection by camera" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "People counter" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Camera groups" })).toBeInTheDocument();
    expect(screen.getByText("Balanced", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(
      screen.getByText("No camera groups yet. Group cameras in the same room to combine their people count."),
    ).toBeInTheDocument();
    const switches = screen.getAllByRole("switch");
    expect(switches.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Enable detection",
      "Pause on battery",
      "Motion detection",
      "Person detection",
      "Car detection",
      "Analyse video for motion",
      "Follow what moves",
      "Keep events",
      "Detect on Front Yard",
      "Detect on Drive",
      "Count people",
    ]);
    // Pause on battery and people counting are off by default.
    const pause = screen.getByRole("switch", { name: "Pause on battery" });
    expect(pause).not.toBeChecked();
    expect(pause).toBeEnabled();
    for (const name of [
      "Enable detection",
      "Motion detection",
      "Person detection",
      "Car detection",
      "Analyse video for motion",
      "Follow what moves",
      "Keep events",
      "Detect on Front Yard",
      "Detect on Drive",
    ]) {
      expect(screen.getByRole("switch", { name })).toBeChecked();
      expect(screen.getByRole("switch", { name })).toBeEnabled();
    }
    // People counting is off by default, with no people API request.
    expect(switches[switches.length - 1]).not.toBeChecked();
    expect(switches[switches.length - 1]).toBeEnabled();
    expect(state.peopleGets).toBe(0);
    expect(
      screen.getAllByText(
        "Counts faces in detections and combines counts across camera groups. Off by default. Recording and detection are unaffected.",
      ),
    ).toHaveLength(2);
    expect(screen.getByText("People counting is off")).toBeInTheDocument();
    expect(screen.getByText("3 of 3 enabled")).toBeInTheDocument();
    expect(screen.getByText("2 of 2 cameras on")).toBeInTheDocument();
    expect(screen.getByText("Built-in")).toBeInTheDocument();
    expect(screen.getByText("Built-in motion-box detector; detections are labelled motion.")).toBeInTheDocument();
    expect(screen.getByText('Applies when a detection model produces the "person" label.')).toBeInTheDocument();
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();

    // Camera cards show honest event counts and the live motion chip.
    const frontCard = screen.getByRole("article", { name: "Detection for Front Yard" });
    expect(within(frontCard).getByText("4 events kept")).toBeInTheDocument();
    expect(within(frontCard).getByText("Motion now")).toBeInTheDocument();
    expect(within(frontCard).getByText("front_yard")).toBeInTheDocument();
    const driveCard = screen.getByRole("article", { name: "Detection for Drive" });
    expect(within(driveCard).getByText("5 events kept")).toBeInTheDocument();
    expect(within(driveCard).queryByText("Motion now")).not.toBeInTheDocument();

    unmount();
    expect(document.title).toBe("Aerie");
  });

  it("turns the master switch off with a callout, disables children and preserves their values", async () => {
    const user = userEvent.setup();
    const state = makeState();
    const fetchMock = mockApi(state);
    renderDetection();
    const master = await screen.findByRole("switch", { name: "Enable detection" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Car detection" })).toBeInTheDocument());

    await user.click(master);
    expect(master).not.toBeChecked();
    expect(
      screen.getByText(
        "Detection is off — recordings and uploads continue; motion analysis, tracked objects and events stop.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Detection paused")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByText("Flow paused", { selector: ".detection-flow-pill" })).toBeInTheDocument();

    for (const name of [
      "Motion detection",
      "Person detection",
      "Car detection",
      "Analyse video for motion",
      "Follow what moves",
      "Keep events",
      "Detect on Front Yard",
      "Detect on Drive",
    ]) {
      expect(screen.getByRole("switch", { name })).toBeDisabled();
      expect(screen.getByRole("switch", { name })).toBeChecked();
    }
    // Paused tiles show zero cameras detecting while cameras keep their draft.
    expect(within(screen.getByRole("group", { name: "Detection summary" })).getByText("0 of 2")).toBeInTheDocument();
    expect(screen.getByText("The master switch pauses motion analysis, routing and keeping events. Recordings continue.")).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: "Detection for Front Yard" })).getByText("Paused")).toBeInTheDocument();

    // Re-enabling keeps every child's value and enables them again.
    await user.click(master);
    expect(master).toBeChecked();
    expect(screen.queryByText(/Detection is off/)).not.toBeInTheDocument();
    for (const name of ["Motion detection", "Person detection", "Car detection", "Detect on Drive"]) {
      expect(screen.getByRole("switch", { name })).toBeEnabled();
      expect(screen.getByRole("switch", { name })).toBeChecked();
    }

    // Reset discards a draft change.
    await user.click(screen.getByRole("switch", { name: "Person detection" }));
    expect(screen.getByRole("switch", { name: "Person detection" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("switch", { name: "Person detection" })).toBeChecked();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(screen.getByText("Changes reset to the saved values.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    // Save with the master off writes every key and reloads the settings.
    await user.click(master);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0]).toEqual({
      method: "PUT",
      url: "/api/aerie/settings/extras",
      body: {
        enabled: false,
        motion: true,
        detection: true,
        events: true,
        people: false,
        pause_on_battery: false,
        types: { motion: true, person: true, car: true },
        cameras: { front_yard: true, drive: true },
        groups: {},
        sensitivity: {
          motion_threshold: 30,
          motion_contour_area: 10,
          detection_min_share: 0.001,
          detection_min_area: 0,
          face_min_size: 24,
          people_min_similarity: 0.7,
          face_merge_similarity: 0.75,
          people_window_seconds: 30,
        },
      },
    });
    expect(await screen.findByText("Saved. Cameras reconnect; detection is off.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
    expect(screen.getByRole("switch", { name: "Enable detection" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Person detection" })).toBeDisabled();
    expect(
      screen.getByText(
        "Detection is off — recordings and uploads continue; motion analysis, tracked objects and events stop.",
      ),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("saves stage, type and camera changes with contextual warnings and every key", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    const car = await screen.findByRole("switch", { name: "Car detection" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Analyse video for motion" })).toBeInTheDocument());

    await user.click(car);
    expect(car).not.toBeChecked();
    expect(screen.getByText("2 of 3 enabled")).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Analyse video for motion" }));
    expect(screen.getByText("Cameras reconnect without motion analysis.")).toBeInTheDocument();
    expect(
      screen.getByText("While motion analysis is off there are no new events and the live view and timeline show no motion."),
    ).toBeInTheDocument();
    expect(screen.getByText("Motion analysis is off, so camera frames do not reach detection types or tracking.")).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Follow what moves" }));
    expect(screen.getByText("Tracking and events pause.")).toBeInTheDocument();
    expect(
      screen.getByText("While Follow what moves is off, objects are not matched into tracks and no new events are kept."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Keep events" }));
    expect(screen.getByText("Recordings continue without new events.")).toBeInTheDocument();
    expect(
      screen.getByText("While Keep events is off, tracked objects are not kept; the event list and its pictures stop updating."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Detect on Drive" }));
    expect(screen.getByRole("switch", { name: "Detect on Drive" })).not.toBeChecked();
    expect(screen.getByText("1 of 2 cameras on")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0]).toEqual({
      method: "PUT",
      url: "/api/aerie/settings/extras",
      body: {
        enabled: true,
        motion: false,
        detection: false,
        events: false,
        people: false,
        pause_on_battery: false,
        types: { motion: true, person: true, car: false },
        cameras: { front_yard: true, drive: false },
        groups: {},
        sensitivity: {
          motion_threshold: 30,
          motion_contour_area: 10,
          detection_min_share: 0.001,
          detection_min_area: 0,
          face_min_size: 24,
          people_min_similarity: 0.7,
          face_merge_similarity: 0.75,
          people_window_seconds: 30,
        },
      },
    });
    expect(await screen.findByText("Saved. Cameras reconnect without motion analysis.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("switch", { name: "Car detection" })).not.toBeChecked());
    expect(screen.getByRole("switch", { name: "Keep events" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Detect on Drive" })).not.toBeChecked();
    expect(screen.getByText("Recordings continue without new events.")).toBeInTheDocument();
  });

  it("saves a type-only change without a reconnect note and writes the motion-only types map", async () => {
    const user = userEvent.setup();
    const state = makeState({
      labelsStatus: 501,
      labels: [],
      settings: {
        extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: {} },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();
    const motion = await screen.findByRole("switch", { name: "Motion detection" });
    await waitFor(() => expect(screen.getByRole("list", { name: "Recent detections" })).toBeInTheDocument());
    expect(screen.queryByRole("switch", { name: "Person detection" })).not.toBeInTheDocument();
    expect(screen.getByText("1 of 1 enabled")).toBeInTheDocument();

    await user.click(motion);
    expect(screen.getByText("0 of 1 enabled")).toBeInTheDocument();
    expect(screen.getByText("All 1 detection types are off, so every detection is filtered out before tracking.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toEqual({
      enabled: true,
      motion: true,
      detection: true,
      events: true,
      people: false,
      pause_on_battery: false,
      types: { motion: false },
      cameras: { front_yard: true, drive: true },
      groups: {},
      sensitivity: {
        motion_threshold: 30,
        motion_contour_area: 10,
        detection_min_share: 0.001,
        detection_min_area: 0,
        face_min_size: 24,
        people_min_similarity: 0.7,
        face_merge_similarity: 0.75,
        people_window_seconds: 30,
      },
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("shows an honest activity error with retry and recovers", async () => {
    const user = userEvent.setup();
    const state = makeState({ eventsStatus: 500 });
    mockApi(state);
    renderDetection();

    expect(await screen.findByText("Activity could not be read")).toBeInTheDocument();
    expect(screen.getByText("events backend down")).toBeInTheDocument();
    expect(screen.getByText("Label mix is unavailable while the activity read fails.")).toBeInTheDocument();
    const tiles = screen.getByRole("group", { name: "Detection summary" });
    expect(within(tiles).getByText("—")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Recent detections" })).not.toBeInTheDocument();

    state.eventsStatus = 200;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Recent detections" })).toBeInTheDocument();
    expect(screen.queryByText("Activity could not be read")).not.toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Detection summary" })).getByText("6")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Events by label" })).toBeInTheDocument();
  });

  it("keeps the last activity on a failed refresh and reports the stale answer", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    expect(await screen.findByRole("list", { name: "Recent detections" })).toBeInTheDocument();

    state.eventsStatus = 502;
    state.eventsMessage = "bad gateway";
    await user.click(screen.getByRole("button", { name: "Refresh activity" }));
    expect(
      await screen.findByText("Activity could not be refreshed. Showing the last answer."),
    ).toBeInTheDocument();
    expect(screen.getByText("bad gateway")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Recent detections" })).toBeInTheDocument();
    const feedCard = screen.getByRole("heading", { name: "Recent detections" }).closest(".detection-feed-card") as HTMLElement;
    state.eventsStatus = 200;
    await user.click(within(feedCard).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.queryByText("Activity could not be refreshed. Showing the last answer.")).not.toBeInTheDocument(),
    );
  });

  it("shows honest empty activity states and updates the empty copy when paused", async () => {
    const user = userEvent.setup();
    const state = makeState({
      events: [],
      total: 0,
      summary: [],
      overview: { cameras: [] },
    });
    mockApi(state);
    renderDetection();

    expect(await screen.findByText("No detections yet")).toBeInTheDocument();
    expect(screen.getByText("Events appear here when a camera detects motion or a tracked object.")).toBeInTheDocument();
    expect(screen.getByText("No labels to show yet. Kept events will break down by label here.")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Detection summary" })).getByText("0")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Recent detections" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Enable detection" }));
    expect(
      screen.getByText("Detection is paused by the master switch. Turn it on and save to start keeping events."),
    ).toBeInTheDocument();
  });

  it("handles missing labels, a failed summary, no cameras and non-persistent settings", async () => {
    const state = makeState({
      labelsStatus: 404,
      labels: [],
      events: [],
      total: 0,
      summary: [],
      summaryStatus: 503,
      overview: null,
      settings: {
        extras: { enabled: true, motion: true, detection: true, events: true, types: {}, cameras: {} },
        cameras: [],
        persistent: false,
      },
    });
    mockApi(state);
    renderDetection();

    expect(await screen.findByText("No detections yet")).toBeInTheDocument();
    expect(
      screen.getByText("Changes here last until the next restart. Set node.settings_file to keep them."),
    ).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Motion detection" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Person detection" })).not.toBeInTheDocument();
    expect(screen.getByText("0 of 0 cameras on")).toBeInTheDocument();
    expect(screen.getByText("No cameras are in the pool yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Settings to find cameras/ })).toHaveAttribute(
      "href",
      "/settings?tab=cameras",
    );
    // Summary failed: today's count stays unavailable and the note is honest.
    const tiles = screen.getByRole("group", { name: "Detection summary" });
    expect(within(tiles).getByText("events today (summary unavailable)")).toBeInTheDocument();
    expect(within(tiles).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("From the most recent events")).toBeInTheDocument();
  });

  it("does not invent today's count when the summary fails but events load", async () => {
    const state = makeState({ summaryStatus: 501 });
    mockApi(state);
    renderDetection();
    expect(await screen.findByRole("list", { name: "Recent detections" })).toBeInTheDocument();
    const tiles = screen.getByRole("group", { name: "Detection summary" });
    expect(within(tiles).getByText("events today (summary unavailable)")).toBeInTheDocument();
    expect(within(tiles).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("The grouped summary is unavailable, so these counts cover the latest events only.")).toBeInTheDocument();
    const mix = screen.getByRole("list", { name: "Events by label" });
    expect(within(mix).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByRole("article", { name: "Detection for Front Yard" })).getByText("1 recent event kept")).toBeInTheDocument();
  });

  it("shows a settings read error with Try again and loads once the API recovers", async () => {
    const user = userEvent.setup();
    const state = makeState({ settingsStatus: 500, settingsMessage: "settings are down" });
    mockApi(state);
    renderDetection();

    expect(await screen.findByText("Detection settings could not be read")).toBeInTheDocument();
    expect(screen.getByText("settings are down")).toBeInTheDocument();
    expect(document.title).toBe("Detection - Aerie");

    state.settingsStatus = 200;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("switch", { name: "Enable detection" })).toBeInTheDocument();
    expect(screen.queryByText("Detection settings could not be read")).not.toBeInTheDocument();
  });

  it("falls back gracefully when a thumbnail fails to load", async () => {
    const state = makeState();
    mockApi(state);
    renderDetection();
    const feed = await screen.findByRole("list", { name: "Recent detections" });
    const firstRow = within(feed).getAllByRole("listitem")[0];
    const img = firstRow.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", "/api/events/e1/thumbnail.jpg");
    fireEvent.error(img);
    await waitFor(() => expect(firstRow.querySelector("img")).toBeNull());
    expect(firstRow.querySelector(".detection-thumb-fallback")).toBeInTheDocument();
  });

  it("applies sensitivity presets, saves the percent as a share and resets", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    await screen.findByRole("switch", { name: "Enable detection" });

    const presets = screen.getByRole("group", { name: "Sensitivity presets" });
    const high = within(presets).getByRole("button", { name: /High sensitivity/ });
    const balanced = within(presets).getByRole("button", { name: /Balanced/ });
    const low = within(presets).getByRole("button", { name: /Low sensitivity/ });
    expect(balanced).toHaveAttribute("aria-pressed", "true");
    expect(high).toHaveAttribute("aria-pressed", "false");
    expect(low).toHaveAttribute("aria-pressed", "false");

    const threshold = screen.getByLabelText("Motion threshold", { selector: "input" });
    const area = screen.getByLabelText("Minimum motion area", { selector: "input" });
    const size = screen.getByLabelText("Minimum detection size", { selector: "input" });
    const minArea = screen.getByLabelText("Minimum detection area", { selector: "input" });
    const faceSize = screen.getByLabelText("Minimum face size", { selector: "input" });
    const match = screen.getByLabelText("Person match threshold", { selector: "input" });
    const countWindow = screen.getByLabelText("Count window", { selector: "input" });
    expect(threshold).toHaveValue("30");
    expect(area).toHaveValue("10");
    expect(minArea).toHaveValue("0");
    expect(size).toHaveValue("0.10");
    expect(faceSize).toHaveValue("24");
    expect(match).toHaveValue("70");
    expect(countWindow).toHaveValue("30");
    expect(screen.getByRole("heading", { level: 3, name: "People counting & faces" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "People counting and faces sensitivity" })).toBeInTheDocument();
    expect(screen.getAllByRole("slider")).toHaveLength(8);
    expect(screen.getByRole("slider", { name: "Motion threshold" })).toHaveAttribute("aria-valuenow", "30");
    expect(screen.getByRole("slider", { name: "Minimum face size" })).toHaveAttribute("aria-valuenow", "24");
    expect(screen.getByRole("slider", { name: "Person match threshold" })).toHaveAttribute("aria-valuenow", "70");
    expect(screen.getByRole("slider", { name: "Count window" })).toHaveAttribute("aria-valuenow", "30");

    // Applying Low sensitivity updates all four controls and marks the draft dirty.
    await user.click(low);
    expect(low).toHaveAttribute("aria-pressed", "true");
    expect(balanced).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Low sensitivity", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(threshold).toHaveValue("50");
    expect(area).toHaveValue("40");
    expect(size).toHaveValue("0.50");
    expect(minArea).toHaveValue("0");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({
      sensitivity: { motion_threshold: 50, motion_contour_area: 40, detection_min_share: 0.005, detection_min_area: 0 },
    });
    expect(await screen.findByText("Saved. Motion sensitivity changes reconnect cameras.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
    expect(low).toHaveAttribute("aria-pressed", "true");

    // Changing one field switches the chip to Custom; Reset restores the saved preset.
    fireEvent.change(threshold, { target: { value: "65" } });
    await waitFor(() => expect(threshold).toHaveValue("65"));
    expect(screen.getByText("Custom", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(threshold).toHaveValue("50");
    expect(screen.getByText("Low sensitivity", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(screen.getByText("Changes reset to the saved values.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("disables sensitivity controls when the master switch is off and preserves values", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    const master = await screen.findByRole("switch", { name: "Enable detection" });
    await user.click(screen.getByRole("button", { name: /High sensitivity/ }));
    const threshold = screen.getByLabelText("Motion threshold", { selector: "input" });
    expect(threshold).toHaveValue("20");
    expect(screen.getByRole("slider", { name: "Motion threshold" })).toHaveAttribute("aria-valuenow", "20");

    await user.click(master);
    for (const name of [/High sensitivity/, /Balanced/, /Low sensitivity/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    for (const label of ["Motion threshold", "Minimum motion area", "Minimum detection size", "Minimum detection area", "Minimum face size", "Person match threshold", "Unknown face merge threshold", "Count window"]) {
      expect(screen.getByLabelText(label, { selector: "input" })).toBeDisabled();
    }
    expect(threshold).toHaveValue("20");

    await user.click(master);
    for (const name of [/High sensitivity/, /Balanced/, /Low sensitivity/]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    for (const label of ["Motion threshold", "Minimum motion area", "Minimum detection size", "Minimum detection area", "Minimum face size", "Person match threshold", "Unknown face merge threshold", "Count window"]) {
      expect(screen.getByLabelText(label, { selector: "input" })).toBeEnabled();
    }
    expect(threshold).toHaveValue("20");
    expect(screen.getByText("High sensitivity", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
  });

  it("loads saved sensitivity from the API and clamps edits before saving", async () => {
    const user = userEvent.setup();
    const state = makeState({
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          types: {},
          cameras: {},
          sensitivity: {
            motion_threshold: 60,
            motion_contour_area: 30,
            detection_min_share: 0.003,
            detection_min_area: 150,
          },
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();
    await screen.findByRole("switch", { name: "Enable detection" });

    const threshold = screen.getByLabelText("Motion threshold", { selector: "input" });
    const area = screen.getByLabelText("Minimum motion area", { selector: "input" });
    const size = screen.getByLabelText("Minimum detection size", { selector: "input" });
    const minArea = screen.getByLabelText("Minimum detection area", { selector: "input" });
    expect(threshold).toHaveValue("60");
    expect(area).toHaveValue("30");
    expect(size).toHaveValue("0.30");
    expect(minArea).toHaveValue("150");
    expect(screen.getByText("Custom", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    fireEvent.change(threshold, { target: { value: "999" } });
    fireEvent.blur(threshold);
    await waitFor(() => expect(threshold).toHaveValue("255"));
    fireEvent.change(size, { target: { value: "0.333" } });
    fireEvent.blur(size);
    await waitFor(() => expect(size).toHaveValue("0.33"));
    fireEvent.change(minArea, { target: { value: "-40" } });
    fireEvent.blur(minArea);
    await waitFor(() => expect(minArea).toHaveValue("0"));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({
      sensitivity: { motion_threshold: 255, motion_contour_area: 30, detection_min_share: 0.0033, detection_min_area: 0 },
    });
    expect(await screen.findByText("Saved. Motion sensitivity changes reconnect cameras.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
  });

  it("warns before leaving with unsaved changes", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    const person = await screen.findByRole("switch", { name: "Person detection" });

    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await user.click(person);
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Reset" }));
    });
    const reset = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reset);
    expect(reset.defaultPrevented).toBe(false);
  });

  it("enables people counting, polls live counts and group totals and saves them", async () => {
    const user = userEvent.setup();
    const state = makeState({
      peopleGets: 0,
      people: {
        enabled: true,
        updated_at: "2026-12-22T12:00:00Z",
        cameras: {
          front_yard: {
            count: 2,
            people: [
              { id: "p1", name: "Alex", known: true, last_seen: SEC - 5, thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" },
              { id: "c1", name: "", known: false, last_seen: SEC - 12, thumbnail_url: "/api/aerie/faces/c1/thumbnail.jpg" },
            ],
          },
          drive: { count: 0, people: [] },
        },
        groups: {
          Porch: {
            cameras: ["front_yard", "drive"],
            count: 2,
            people: [{ id: "p1", name: "Alex", known: true, last_seen: SEC - 5, thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" }],
          },
        },
      },
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          people: false,
          types: {},
          cameras: {},
          groups: { Porch: ["front_yard", "drive"] },
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();

    const count = await screen.findByRole("switch", { name: "Count people" });
    expect(count).not.toBeChecked();
    expect(screen.getByText("People counting is off")).toBeInTheDocument();
    // Off by default: nothing is requested from the people API.
    expect(state.peopleGets).toBe(0);

    // Saved group card shows its cameras and explains combined counts need people on.
    const groupCard = screen.getByRole("article", { name: "Camera group Porch" });
    expect(within(groupCard).getByText("Front Yard")).toBeInTheDocument();
    expect(within(groupCard).getByText("Drive")).toBeInTheDocument();
    expect(within(groupCard).getByText("Combined count shows when Count people is on.")).toBeInTheDocument();

    await user.click(count);
    expect(count).toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await waitFor(() => expect(state.peopleGets).toBe(1));

    const front = await screen.findByRole("article", { name: "People on Front Yard" });
    expect(within(front).getByText("2")).toBeInTheDocument();
    expect(within(front).getByText("Alex")).toBeInTheDocument();
    expect(within(front).getByText("Known")).toBeInTheDocument();
    expect(within(front).getByText("Unknown face")).toBeInTheDocument();
    expect(within(front).getByText("Unknown")).toBeInTheDocument();
    expect(imageUrls(front)).toEqual([
      "/api/aerie/faces/p1/thumbnail.jpg",
      "/api/aerie/faces/c1/thumbnail.jpg",
    ]);
    const drive = screen.getByRole("article", { name: "People on Drive" });
    expect(within(drive).getByText("0")).toBeInTheDocument();
    expect(within(drive).getByText("No one counted here right now.")).toBeInTheDocument();

    // The group card shows the combined count from the people API.
    const liveGroup = screen.getByRole("article", { name: "Camera group Porch" });
    await waitFor(() => expect(within(liveGroup).getByText("people counted now")).toBeInTheDocument());
    expect(within(liveGroup).getByText("2")).toBeInTheDocument();
    expect(within(liveGroup).getByText("Alex")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toEqual({
      enabled: true,
      motion: true,
      detection: true,
      events: true,
      people: true,
      pause_on_battery: false,
      types: { motion: true, person: true, car: true },
      cameras: { front_yard: true, drive: true },
      groups: { Porch: ["front_yard", "drive"] },
      sensitivity: {
        motion_threshold: 30,
        motion_contour_area: 10,
        detection_min_share: 0.001,
        detection_min_area: 0,
        face_min_size: 24,
        people_min_similarity: 0.7,
        face_merge_similarity: 0.75,
        people_window_seconds: 30,
      },
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
  });

  it("shows honest people API errors with retry and thumbnail fallbacks", async () => {
    const user = userEvent.setup();
    const state = makeState({ peopleStatus: 500, people: { enabled: true, cameras: {}, groups: {} } });
    mockApi(state);
    renderDetection();
    const count = await screen.findByRole("switch", { name: "Count people" });
    await user.click(count);

    expect(await screen.findByText("People counts could not be read")).toBeInTheDocument();
    expect(screen.getByText("people backend down")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "People on Front Yard" })).not.toBeInTheDocument();

    state.peopleStatus = 200;
    state.people = {
      enabled: true,
      cameras: {
        front_yard: {
          count: 1,
          people: [{ id: "p1", name: "Sam", known: true, last_seen: SEC - 2, thumbnail_url: "" }],
        },
      },
      groups: {},
    };
    await user.click(screen.getByRole("button", { name: "Try again" }));
    const front = await screen.findByRole("article", { name: "People on Front Yard" });
    expect(screen.queryByText("People counts could not be read")).not.toBeInTheDocument();
    expect(within(front).getByText("Sam")).toBeInTheDocument();
    // A missing thumbnail URL falls back to the face thumbnail endpoint, then to an icon.
    expect(imageUrls(front)).toEqual(["/api/aerie/faces/p1/thumbnail.jpg"]);
    const img = front.querySelector("img") as HTMLImageElement;
    fireEvent.error(img);
    await waitFor(() => expect(front.querySelector("img")).toBeNull());
    expect(front.querySelector(".detection-person-avatar.is-fallback")).toBeInTheDocument();
  });

  it("explains when people counting is on in the draft but not active on the node", async () => {
    const user = userEvent.setup();
    const state = makeState({ people: { enabled: false, cameras: {}, groups: {} } });
    mockApi(state);
    renderDetection();
    await user.click(await screen.findByRole("switch", { name: "Count people" }));
    expect(await screen.findByText("People counting is not saved yet.")).toBeInTheDocument();
    expect(screen.getByText("Save changes to start counting people on cameras and groups.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByText("People counting is not active on the node yet.")).not.toBeInTheDocument();
  });

  it("reports an honest notice when saved people counting is off on the node", async () => {
    const state = makeState({
      people: { enabled: false, cameras: {}, groups: {} },
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          people: true,
          types: {},
          cameras: {},
          groups: { Porch: ["front_yard"] },
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();
    const count = await screen.findByRole("switch", { name: "Count people" });
    expect(count).toBeChecked();
    expect(await screen.findByText("People counting is not active on the node yet.")).toBeInTheDocument();
    const group = screen.getByRole("article", { name: "Camera group Porch" });
    expect(within(group).getByText("Save changes to see combined counts.")).toBeInTheDocument();
  });

  it("adds, renames and removes camera groups with validation, reset and save", async () => {
    const user = userEvent.setup();
    const state = makeState({
      people: {
        enabled: true,
        cameras: {},
        groups: { Porch: { cameras: ["front_yard"], count: 1, people: [] } },
      },
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          people: true,
          types: {},
          cameras: {},
          groups: { Porch: ["front_yard"] },
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();
    await screen.findByRole("article", { name: "Camera group Porch" });
    expect(screen.getByText("1 group")).toBeInTheDocument();

    // Empty name is rejected.
    await user.click(screen.getByRole("button", { name: "Add group" }));
    expect(screen.getByText("Enter a group name.")).toBeInTheDocument();

    // Duplicate names are rejected (case-insensitive).
    await user.type(screen.getByLabelText("Group name"), "porch");
    await user.click(screen.getByRole("checkbox", { name: "Include Front Yard in group" }));
    await user.click(screen.getByRole("button", { name: "Add group" }));
    expect(screen.getByText("A group with this name already exists.")).toBeInTheDocument();

    // A new name needs at least one camera.
    await user.clear(screen.getByLabelText("Group name"));
    await user.type(screen.getByLabelText("Group name"), "Hall");
    await user.click(screen.getByRole("checkbox", { name: "Include Front Yard in group" }));
    await user.click(screen.getByRole("button", { name: "Add group" }));
    expect(screen.getByText("Choose at least one camera.")).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Include Front Yard in group" }));
    await user.click(screen.getByRole("checkbox", { name: "Include Drive in group" }));
    await user.click(screen.getByRole("button", { name: "Add group" }));
    const hall = screen.getByRole("article", { name: "Camera group Hall" });
    expect(within(hall).getByText("Front Yard")).toBeInTheDocument();
    expect(within(hall).getByText("Drive")).toBeInTheDocument();
    // Unsaved group has no combined count until saved.
    expect(within(hall).getByText("Save changes to see the combined count.")).toBeInTheDocument();
    expect(screen.getByLabelText("Group name")).toHaveValue("");
    expect(screen.getByText("2 groups")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    // Rename validates uniqueness and keeps cameras on success.
    await user.click(screen.getByRole("button", { name: "Rename group Hall" }));
    const renameInput = screen.getByLabelText("New name for group Hall");
    await user.clear(renameInput);
    await user.type(renameInput, "Porch");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(screen.getByText("A group with this name already exists.")).toBeInTheDocument();
    await user.clear(renameInput);
    await user.type(renameInput, "Entry");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    const entry = screen.getByRole("article", { name: "Camera group Entry" });
    expect(within(entry).getByText("Front Yard")).toBeInTheDocument();
    expect(within(entry).getByText("Drive")).toBeInTheDocument();

    // Cancel leaves a rename untouched.
    await user.click(screen.getByRole("button", { name: "Rename group Entry" }));
    await user.type(screen.getByLabelText("New name for group Entry"), "x");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("article", { name: "Camera group Entry" })).toBeInTheDocument();

    // Remove drops the group from the draft; Reset restores the saved groups.
    await user.click(screen.getByRole("button", { name: "Remove group Porch" }));
    expect(screen.queryByRole("article", { name: "Camera group Porch" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("article", { name: "Camera group Porch" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Camera group Entry" })).not.toBeInTheDocument();
    expect(screen.getByText("Changes reset to the saved values.")).toBeInTheDocument();

    // Add Entry again and save the groups with every other key.
    await user.type(screen.getByLabelText("Group name"), "Entry");
    await user.click(screen.getByRole("checkbox", { name: "Include Drive in group" }));
    await user.click(screen.getByRole("button", { name: "Add group" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({
      people: true,
      groups: { Porch: ["front_yard"], Entry: ["drive"] },
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Camera group Entry" })).toBeInTheDocument();
  });

  it("edits people counting and face sensitivity, keeps them across presets and saves shares", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    await screen.findByRole("switch", { name: "Enable detection" });

    const faceSize = screen.getByLabelText("Minimum face size", { selector: "input" });
    const match = screen.getByLabelText("Person match threshold", { selector: "input" });
    const countWindow = screen.getByLabelText("Count window", { selector: "input" });
    expect(faceSize).toHaveValue("24");
    expect(match).toHaveValue("70");
    expect(countWindow).toHaveValue("30");

    fireEvent.change(faceSize, { target: { value: "48" } });
    fireEvent.blur(faceSize);
    fireEvent.change(match, { target: { value: "82" } });
    fireEvent.blur(match);
    fireEvent.change(countWindow, { target: { value: "45" } });
    fireEvent.blur(countWindow);
    await waitFor(() => expect(faceSize).toHaveValue("48"));
    expect(match).toHaveValue("82");
    expect(countWindow).toHaveValue("45");
    // Face and people thresholds do not change the motion sensitivity preset.
    expect(screen.getByText("Balanced", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    // Applying a motion preset keeps the chosen people settings.
    await user.click(screen.getByRole("button", { name: /Low sensitivity/ }));
    expect(faceSize).toHaveValue("48");
    expect(match).toHaveValue("82");
    expect(countWindow).toHaveValue("45");
    // Reset restores the defaults from saved settings.
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(faceSize).toHaveValue("24");
    expect(match).toHaveValue("70");
    expect(countWindow).toHaveValue("30");

    fireEvent.change(faceSize, { target: { value: "48" } });
    fireEvent.blur(faceSize);
    fireEvent.change(match, { target: { value: "82" } });
    fireEvent.blur(match);
    fireEvent.change(countWindow, { target: { value: "45" } });
    fireEvent.blur(countWindow);
    await waitFor(() => expect(faceSize).toHaveValue("48"));

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({
      sensitivity: {
        motion_threshold: 30,
        motion_contour_area: 10,
        detection_min_share: 0.001,
        detection_min_area: 0,
        face_min_size: 48,
        people_min_similarity: 0.82,
        people_window_seconds: 45,
      },
    });
    // Only people settings changed: no reconnect note, plain Saved.
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
  });

  it("loads saved people sensitivity and clamps out-of-range edits", async () => {
    const user = userEvent.setup();
    const state = makeState({
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          types: {},
          cameras: {},
          sensitivity: {
            motion_threshold: 30,
            motion_contour_area: 10,
            detection_min_share: 0.001,
            detection_min_area: 0,
            face_min_size: 40,
            people_min_similarity: 0.62,
            people_window_seconds: 120,
          },
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
      },
    });
    mockApi(state);
    renderDetection();
    await screen.findByRole("switch", { name: "Enable detection" });
    const faceSize = screen.getByLabelText("Minimum face size", { selector: "input" });
    const match = screen.getByLabelText("Person match threshold", { selector: "input" });
    const countWindow = screen.getByLabelText("Count window", { selector: "input" });
    expect(faceSize).toHaveValue("40");
    expect(match).toHaveValue("62");
    expect(countWindow).toHaveValue("120");
    expect(screen.getByText("Balanced", { selector: ".detection-sensitivity-chip" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    fireEvent.change(faceSize, { target: { value: "999" } });
    fireEvent.blur(faceSize);
    await waitFor(() => expect(faceSize).toHaveValue("200"));
    fireEvent.change(match, { target: { value: "99" } });
    fireEvent.blur(match);
    await waitFor(() => expect(match).toHaveValue("95"));
    fireEvent.change(countWindow, { target: { value: "1" } });
    fireEvent.blur(countWindow);
    await waitFor(() => expect(countWindow).toHaveValue("5"));

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({
      sensitivity: {
        face_min_size: 200,
        people_min_similarity: 0.95,
        people_window_seconds: 5,
      },
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("edits the unknown face merge threshold, shows Off at 100 and saves it as a share", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();
    await screen.findByRole("switch", { name: "Enable detection" });

    const merge = screen.getByLabelText("Unknown face merge threshold", { selector: "input" });
    const slider = screen.getByRole("slider", { name: "Unknown face merge threshold" });
    expect(merge).toHaveValue("75");
    expect(slider).toHaveAttribute("aria-valuenow", "75");

    // The slider tooltip shows the percent, and Off once merging is at 100%.
    fireEvent.mouseEnter(slider);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("75%");
    fireEvent.change(merge, { target: { value: "100" } });
    fireEvent.blur(merge);
    await waitFor(() => expect(merge).toHaveValue("100"));
    expect(slider).toHaveAttribute("aria-valuenow", "100");
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Off"));

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({ sensitivity: { face_merge_similarity: 1 } });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();

    // A lower percent is saved back as its 0..1 share.
    fireEvent.change(merge, { target: { value: "50" } });
    fireEvent.blur(merge);
    await waitFor(() => expect(merge).toHaveValue("50"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(2));
    expect(state.requests[1].body).toMatchObject({ sensitivity: { face_merge_similarity: 0.5 } });
  });

  it("keeps pause on battery off by default, saves it and shows the paused notice", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderDetection();

    const pause = await screen.findByRole("switch", { name: "Pause on battery" });
    expect(pause).not.toBeChecked();
    expect(screen.queryByText("Detection is paused: this device is running on battery.")).not.toBeInTheDocument();

    await user.click(pause);
    expect(pause).toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    // Once saved, the node reports that detection is really paused.
    state.settings = { ...state.settings, detection_paused: true };
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(1));
    expect(state.requests[0].body).toMatchObject({ pause_on_battery: true });
    expect(await screen.findByText("Detection is paused: this device is running on battery.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled());
  });

  it("loads a saved pause on battery with its notice", async () => {
    const state = makeState({
      settings: {
        extras: {
          enabled: true,
          motion: true,
          detection: true,
          events: true,
          pause_on_battery: true,
          types: {},
          cameras: {},
        },
        cameras: [{ name: "front_yard" }, { name: "drive" }],
        persistent: true,
        detection_paused: true,
      },
    });
    mockApi(state);
    renderDetection();

    expect(await screen.findByRole("switch", { name: "Pause on battery" })).toBeChecked();
    expect(screen.getByText("Detection is paused: this device is running on battery.")).toBeInTheDocument();
  });
});

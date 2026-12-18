import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import dayjs from "dayjs";
import EventFiltersBar from "./EventFiltersBar";
import { emptyFilters, filterChips, type EventFilters } from "./filters";
import { dayBoundsFor, dayOf } from "./format";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const options = {
  cameras: ["front", "garage"],
  labels: ["car", "person"],
  zones: ["porch"],
  subLabels: ["adult"],
  groups: [],
};

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderBar(filters: EventFilters = emptyFilters(), over: Record<string, unknown> = {}) {
  const props = {
    filters,
    options,
    onPatch: vi.fn(),
    onClear: vi.fn(),
    onRemoveChip: vi.fn(),
    onNeedOptions: vi.fn(),
    ...over,
  };
  return { props, ...render(<EventFiltersBar {...props} />) };
}

function stubCalendar() {
  const today = dayOf(Date.now() / 1000);
  return stubFetch((url) => {
    if (url.startsWith("/api/events/summary")) {
      return jsonResponse([{ camera: "front", label: "person", day: today, data: {}, zones: [], count: 3 }]);
    }
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
    throw new Error(`unexpected request ${url}`);
  });
}

describe("EventFiltersBar", () => {
  it("renders every filter field and disables clear when nothing is set", () => {
    renderBar();

    for (const label of [
      "Camera",
      "Label",
      "Zone",
      "Sub-label",
      "Min score",
      "Max score",
      "Has clip",
      "Has snapshot",
      "Time range",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: "Filter by camera" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by label" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by zone" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by sub-label" })).toBeInTheDocument();
    expect(screen.getByLabelText("Minimum score")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximum score")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Has clip" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Has snapshot" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Clear filters/ })).toBeDisabled();
    expect(screen.queryByText("Active filters")).not.toBeInTheDocument();
  });

  it("shows chips for the active filters and removes one", async () => {
    const filters: EventFilters = {
      ...emptyFilters(),
      cameras: ["front"],
      groups: ["outside"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
      maxScore: 1,
      hasClip: true,
      hasSnapshot: false,
    };
    const onRemoveChip = vi.fn();
    const onClear = vi.fn();
    const user = userEvent.setup();
    renderBar(filters, { onRemoveChip, onClear });

    expect(screen.getByText("Active filters")).toBeInTheDocument();
    for (const chip of filterChips(filters)) {
      expect(screen.getByText(chip.label)).toBeInTheDocument();
    }
    expect(screen.getByText("Score ≥ 80%")).toBeInTheDocument();
    expect(screen.getByText("Score ≤ 100%")).toBeInTheDocument();
    expect(screen.getByText("Has clip: Yes")).toBeInTheDocument();
    expect(screen.getByText("Has snapshot: No")).toBeInTheDocument();

    const clear = screen.getByRole("button", { name: /Clear filters/ });
    expect(clear).toBeEnabled();
    await user.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);

    await user.click(screen.getByLabelText("Remove Camera: front"));
    expect(onRemoveChip).toHaveBeenCalledWith(expect.objectContaining({ kind: "camera", value: "front" }));

    await user.click(screen.getByLabelText("Remove Score ≥ 80%"));
    expect(onRemoveChip).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "minScore", value: 0.8 }));

    await user.click(screen.getByLabelText("Remove Has clip: Yes"));
    expect(onRemoveChip).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "hasClip", value: true }));
  });

  it("picks cameras, labels and score bounds", async () => {
    const onPatch = vi.fn();
    const onNeedOptions = vi.fn();
    const user = userEvent.setup();
    renderBar(emptyFilters(), { onPatch, onNeedOptions });

    await user.click(screen.getByRole("combobox", { name: "Filter by camera" }));
    expect(onNeedOptions).toHaveBeenCalled();
    const front = await screen.findByText("front", { selector: ".ant-select-item-option-content" });
    await user.click(front);
    expect(onPatch).toHaveBeenLastCalledWith({ cameras: ["front"], groups: [] });

    const min = screen.getByLabelText("Minimum score");
    await user.type(min, "80");
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith({ minScore: 0.8 }));
    const max = screen.getByLabelText("Maximum score");
    await user.type(max, "50");
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith({ maxScore: 0.5 }));

    await user.click(screen.getByRole("combobox", { name: "Has clip" }));
    await user.click(
      await screen.findByText("Yes", {
        selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
      }),
    );
    expect(onPatch).toHaveBeenLastCalledWith({ hasClip: true });

    await user.click(screen.getByRole("combobox", { name: "Has snapshot" }));
    const noOptions = await screen.findAllByText("No", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    });
    await user.click(noOptions[noOptions.length - 1]);
    expect(onPatch).toHaveBeenLastCalledWith({ hasSnapshot: false });
  });

  it("offers camera groups in the camera select", async () => {
    const onPatch = vi.fn();
    const user = userEvent.setup();
    renderBar(emptyFilters(), {
      onPatch,
      options: { ...options, groups: ["outside"] },
    });
    await user.click(screen.getByRole("combobox", { name: "Filter by camera" }));
    const group = await screen.findByText("Group: outside", { selector: ".ant-select-item-option-content" });
    await user.click(group);
    expect(onPatch).toHaveBeenLastCalledWith({ cameras: [], groups: ["outside"] });
  });

  it("shows the current range and clears it", async () => {
    const onPatch = vi.fn();
    const filters: EventFilters = { ...emptyFilters(), after: 1_700_000_000, before: 1_700_003_600 };
    const { container } = renderBar(filters, { onPatch });

    const inputs = container.querySelectorAll(".ant-picker-range input");
    expect(inputs.length).toBe(2);
    expect((inputs[0] as HTMLInputElement).value).not.toBe("");
    expect((inputs[1] as HTMLInputElement).value).not.toBe("");
    // The whole range picker is labelled.
    expect(screen.getAllByLabelText("Time range").length).toBeGreaterThan(0);

    // The range's clear icon drops both ends.
    const clearIcon = container.querySelector(".ant-picker-clear");
    expect(clearIcon).not.toBeNull();
    fireEvent.click(clearIcon!);
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith({ after: undefined, before: undefined }));
  });

  it("lists a chosen value without needing the options to include it", () => {
    const filters: EventFilters = { ...emptyFilters(), cameras: ["unlisted"] };
    renderBar(filters, { options: { cameras: [], labels: [], zones: [], subLabels: [], groups: [] } });
    expect(screen.getByText("Camera: unlisted")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove Camera: unlisted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Clear filters/ })).toBeEnabled();
  });

  it("opens the activity calendar, reads summaries with timezone and cameras, and picks a day", async () => {
    const ui = { timezone: "UTC", time_format: "24hour" as const };
    const today = dayOf(Date.now() / 1000, ui);
    const bounds = dayBoundsFor(today, ui);
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/events/summary")) {
        return jsonResponse([{ camera: "front", label: "person", day: today, data: {}, zones: [], count: 3 }]);
      }
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onPatch = vi.fn();
    const user = userEvent.setup();
    renderBar({ ...emptyFilters(), cameras: ["front"] }, { onPatch, ui });

    await user.click(screen.getByRole("button", { name: /Pick a day/ }));
    const calendar = await screen.findByTestId("event-activity-calendar");
    expect(calendar).toBeInTheDocument();

    await waitFor(() => {
      const cell = calendar.querySelector(`[data-calendar-day="${today}"]`);
      expect(cell).not.toBeNull();
      expect(cell).toHaveAttribute("data-calendar-events", "3");
      expect(cell).toHaveAttribute("data-calendar-recordings", "true");
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/events/summary?timezone=UTC&cameras=front`,
      undefined,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/recordings/summary?timezone=UTC&cameras=front`,
      undefined,
    );

    const cell = calendar.querySelector(`[data-calendar-day="${today}"]`) as HTMLElement;
    await user.click(cell);
    expect(onPatch).toHaveBeenLastCalledWith({ after: bounds.after, before: bounds.before });
  });

  it("sends the selected camera group to both event and recording calendar summaries", async () => {
    const today = dayOf(Date.now() / 1000, { timezone: "UTC" });
    const fetchMock = stubFetch((url) => {
      if (url.startsWith("/api/events/summary")) {
        return jsonResponse([{ camera: "front", label: "person", day: today, data: {}, zones: [], count: 1 }]);
      }
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({ [today]: true });
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    renderBar(
      { ...emptyFilters(), groups: ["outside"] },
      { ui: { timezone: "UTC" } },
    );
    await user.click(screen.getByRole("button", { name: /Pick a day/ }));
    await screen.findByTestId("event-activity-calendar");
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/events/summary?timezone=UTC&groups=outside", undefined),
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/recordings/summary?timezone=UTC&groups=outside", undefined);
  });

  it("navigates days, disables Next day on today and picks the last 24 hours or all time", async () => {
    stubCalendar();
    const fixed = dayjs("2026-12-22T12:00:00").unix();
    const onPatch = vi.fn();
    const user = userEvent.setup();
    const { props, rerender } = renderBar(emptyFilters(), { onPatch, now: () => fixed });

    // Today: Next day is disabled and does not patch the filters.
    const nextToday = screen.getByRole("button", { name: "Next day" });
    expect(nextToday).toBeDisabled();
    expect(nextToday).toHaveAttribute("title", "No future days");
    fireEvent.click(nextToday);
    expect(onPatch).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Previous day" }));
    expect(onPatch).toHaveBeenLastCalledWith(dayBoundsFor(dayjs("2026-12-21").format("YYYY-MM-DD")));

    // From yesterday, Next day advances only to today and stops there.
    onPatch.mockClear();
    rerender(
      <EventFiltersBar
        {...props}
        filters={{ ...emptyFilters(), ...dayBoundsFor(dayjs("2026-12-21").format("YYYY-MM-DD")) }}
      />,
    );
    const next = screen.getByRole("button", { name: "Next day" });
    expect(next).toBeEnabled();
    await user.click(next);
    expect(onPatch).toHaveBeenLastCalledWith(dayBoundsFor(dayjs("2026-12-22").format("YYYY-MM-DD")));

    await user.click(screen.getByRole("button", { name: /Pick a day/ }));
    await screen.findByTestId("event-activity-calendar");
    await user.click(screen.getByRole("button", { name: "Last 24 hours" }));
    expect(onPatch).toHaveBeenLastCalledWith({ after: fixed - 86400, before: fixed });

    await user.click(screen.getByRole("button", { name: /Pick a day/ }));
    await screen.findByTestId("event-activity-calendar");
    await user.click(screen.getByRole("button", { name: "All time" }));
    expect(onPatch).toHaveBeenLastCalledWith({ after: undefined, before: undefined });
  });

  it("uses the configured timezone for calendar today and future dates", async () => {
    // 2026-12-22 02:00 UTC is 2026-12-21 21:00 in New York.
    const fixed = Date.UTC(2026, 11, 22, 2, 0, 0) / 1000;
    const ui = { timezone: "America/New_York", time_format: "12hour" as const };
    const onPatch = vi.fn();
    stubFetch((url) => {
      if (url.startsWith("/api/events/summary")) return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    renderBar(emptyFilters(), { onPatch, ui, now: () => fixed });

    await user.click(screen.getByRole("button", { name: /Pick a day/ }));
    const calendar = await screen.findByTestId("event-activity-calendar");
    const todayCell = calendar.querySelector('[data-calendar-day="2026-12-21"]') as HTMLElement;
    expect(todayCell).not.toBeNull();
    expect(todayCell).toHaveClass("ant-picker-calendar-date-today");
    const tomorrow = calendar.querySelector('[data-calendar-day="2026-12-22"]') as HTMLElement;
    expect(tomorrow).not.toBeNull();
    expect(tomorrow).not.toHaveClass("ant-picker-calendar-date-today");
    expect(tomorrow.closest(".ant-picker-cell")).toHaveClass("ant-picker-cell-disabled");
    await user.click(tomorrow);
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("offers a Face filter from the face library and patches the chosen person", async () => {
    const onPatch = vi.fn();
    const fetchMock = stubFaces([
      { id: "p1", name: "Alex", known: true },
      { id: "c1", name: "", known: false },
    ]);
    const user = userEvent.setup();
    renderBar(emptyFilters(), { onPatch });

    const faceSelect = await screen.findByRole("combobox", { name: "Filter by face" });
    expect(screen.getByText("Face", { selector: "label span" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/aerie/faces", undefined);
    expect(screen.getByText("Any face")).toBeInTheDocument();

    await user.click(faceSelect);
    const alex = await screen.findByText("Alex", { selector: ".ant-select-item-option-content" });
    await user.click(alex);
    expect(onPatch).toHaveBeenLastCalledWith({ face: "p1" });
  });

  it("shows a removable Face chip for an active face filter and clears it", async () => {
    const onPatch = vi.fn();
    const onRemoveChip = vi.fn();
    const onClear = vi.fn();
    stubFaces([{ id: "p1", name: "Alex", known: true }]);
    const user = userEvent.setup();
    const filters: EventFilters = { ...emptyFilters(), face: "p1" };
    renderBar(filters, { onPatch, onRemoveChip, onClear });

    const remove = await screen.findByLabelText("Remove Face: Alex");
    expect(screen.getByText("Face: Alex")).toBeInTheDocument();
    const faceSelect = screen.getByRole("combobox", { name: "Filter by face" });
    expect(faceSelect.closest(".ant-select")).toHaveTextContent("Alex");

    await user.click(remove);
    expect(onRemoveChip).toHaveBeenCalledWith({
      key: "face:p1",
      kind: "face",
      value: "p1",
      label: "Face: Alex",
    });
    await user.click(screen.getByRole("button", { name: /Clear filters/ }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("hides the Face filter gracefully when the face library is unavailable", async () => {
    const fetchMock = stubFaces(null, 404);
    renderBar(emptyFilters());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/aerie/faces", undefined));
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Filter by face" })).not.toBeInTheDocument());
    expect(screen.queryByText("Face", { selector: "label span" })).not.toBeInTheDocument();

    // An active face deep link still shows a control to clear it, labelled Unknown.
    cleanup();
    stubFaces(null, 500);
    renderBar({ ...emptyFilters(), face: "c1" });
    expect(await screen.findByText("Face: Unknown")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by face" }).closest(".ant-select")).toHaveTextContent("Unknown");
  });
});

function stubFaces(people: unknown, status = 200) {
  return stubFetch((url) => {
    if (url === "/api/aerie/faces") {
      if (status !== 200) return jsonResponse({ message: "faces down" }, status, "Error");
      return jsonResponse({ people });
    }
    if (url.startsWith("/api/events/summary")) return jsonResponse([]);
    if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
    throw new Error(`unexpected request ${url}`);
  });
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventFiltersBar from "./EventFiltersBar";
import { emptyFilters, filterChips, type EventFilters } from "./filters";
import { stubAntdEnvironment } from "../../test/helpers";

const options = {
  cameras: ["front", "garage"],
  labels: ["car", "person"],
  zones: ["porch"],
  subLabels: ["adult"],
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

describe("EventFiltersBar", () => {
  it("renders every filter field and disables clear when nothing is set", () => {
    renderBar();

    for (const label of ["Camera", "Label", "Zone", "Sub-label", "Min score", "Time range"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: "Filter by camera" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by label" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by zone" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by sub-label" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Minimum score" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Clear filters/ })).toBeDisabled();
    expect(screen.queryByText("Active filters")).not.toBeInTheDocument();
  });

  it("shows chips for the active filters and removes one", async () => {
    const filters: EventFilters = {
      ...emptyFilters(),
      cameras: ["front"],
      labels: ["person"],
      zones: ["porch"],
      subLabels: ["adult"],
      after: 1_700_000_000,
      before: 1_700_003_600,
      minScore: 0.8,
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

    const clear = screen.getByRole("button", { name: /Clear filters/ });
    expect(clear).toBeEnabled();
    await user.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);

    await user.click(screen.getByLabelText("Remove Camera: front"));
    expect(onRemoveChip).toHaveBeenCalledWith(expect.objectContaining({ kind: "camera", value: "front" }));

    await user.click(screen.getByLabelText("Remove Score ≥ 80%"));
    expect(onRemoveChip).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "minScore", value: 0.8 }));
  });

  it("picks cameras, labels and a minimum score", async () => {
    const onPatch = vi.fn();
    const onNeedOptions = vi.fn();
    const user = userEvent.setup();
    renderBar(emptyFilters(), { onPatch, onNeedOptions });

    await user.click(screen.getByRole("combobox", { name: "Filter by camera" }));
    expect(onNeedOptions).toHaveBeenCalled();
    const front = await screen.findByText("front", { selector: ".ant-select-item-option-content" });
    await user.click(front);
    expect(onPatch).toHaveBeenLastCalledWith({ cameras: ["front"] });

    await user.click(screen.getByRole("combobox", { name: "Minimum score" }));
    const eighty = await screen.findByText("≥ 80%", { selector: ".ant-select-item-option-content" });
    await user.click(eighty);
    expect(onPatch).toHaveBeenLastCalledWith({ minScore: 0.8 });
  });

  it("shows the current range and clears it", async () => {
    const onPatch = vi.fn();
    const filters: EventFilters = { ...emptyFilters(), after: 1_700_000_000, before: 1_700_003_600 };
    const { container } = renderBar(filters, { onPatch });

    const inputs = container.querySelectorAll(".ant-picker-range input");
    expect(inputs.length).toBe(2);
    expect((inputs[0] as HTMLInputElement).value).not.toBe("");
    expect((inputs[1] as HTMLInputElement).value).not.toBe("");

    // The range's clear icon drops both ends.
    const clearIcon = container.querySelector(".ant-picker-clear");
    expect(clearIcon).not.toBeNull();
    fireEvent.click(clearIcon!);
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith({ after: undefined, before: undefined }));
  });

  it("lists a chosen value without needing the options to include it", () => {
    const filters: EventFilters = { ...emptyFilters(), cameras: ["unlisted"] };
    renderBar(filters, { options: { cameras: [], labels: [], zones: [], subLabels: [] } });
    expect(screen.getByText("Camera: unlisted")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove Camera: unlisted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Clear filters/ })).toBeEnabled();
  });
});

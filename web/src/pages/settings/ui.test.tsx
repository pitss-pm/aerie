import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EffectBox, FeedbackAlert, NumberField, SectionHint, SettingRow } from "./ui";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("settings ui helpers", () => {
  it("renders a labelled row with optional marker, help and why text", () => {
    render(
      <SettingRow id="field" label="Client ID" optional help="Help text" why="Why text">
        <input id="field" />
      </SettingRow>,
    );
    expect(screen.getByLabelText("Client ID")).toBeInTheDocument();
    expect(screen.getByText("Optional")).toBeInTheDocument();
    expect(screen.getByText("Help text")).toBeInTheDocument();
    expect(screen.getByText("Why text")).toBeInTheDocument();
  });

  it("reports numeric changes and clears to null", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<NumberField id="n" ariaLabel="Count" value={12} onChange={onChange} min={1} unit="days" />);
    const input = screen.getByLabelText("Count");
    expect(input).toHaveValue("12");
    expect(input).toHaveAttribute("aria-valuemin", "1");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByText("days")).toBeInTheDocument();

    await user.clear(input);
    expect(onChange).toHaveBeenLastCalledWith(null);

    await user.type(input, "7");
    expect(onChange).toHaveBeenLastCalledWith(7);

    rerender(
      <>
        <NumberField id="n" ariaLabel="Count" value={12} onChange={onChange} min={1} unit="days" />
        <NumberField id="d" ariaLabel="Decimal" value={1.5} onChange={onChange} inputMode="decimal" unit="s" />
      </>,
    );
    expect(screen.getByLabelText("Decimal")).toHaveAttribute("inputmode", "decimal");
  });

  it("renders feedback alerts by kind and hides when empty", () => {
    const { rerender } = render(<FeedbackAlert feedback={undefined} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<FeedbackAlert feedback={{ kind: "ok", text: "Saved." }} />);
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveClass("ant-alert-success");

    rerender(<FeedbackAlert feedback={{ kind: "error", text: "Broken." }} />);
    expect(screen.getByText("Broken.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveClass("ant-alert-error");

    rerender(<FeedbackAlert feedback={{ kind: "info", text: "Saving…" }} />);
    expect(screen.getByRole("alert")).toHaveClass("ant-alert-info");
  });

  it("styles the effect box as deleting when asked and renders hints", () => {
    const { rerender } = render(
      <>
        <EffectBox text="Nothing is deleted." />
        <SectionHint>Hint text</SectionHint>
      </>,
    );
    expect(screen.getByText("Nothing is deleted.")).not.toHaveClass("deletes");
    expect(screen.getByText("Hint text")).toBeInTheDocument();

    rerender(<EffectBox text="12 recordings would be deleted now." deletes />);
    expect(screen.getByText("12 recordings would be deleted now.")).toHaveClass("deletes");
  });
});

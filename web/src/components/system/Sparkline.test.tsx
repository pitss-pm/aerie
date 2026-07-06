import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Sparkline from "./Sparkline";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Sparkline", () => {
  it("shows an honest placeholder when every value is unknown", () => {
    render(
      <Sparkline
        series={[{ name: "CPU", values: [null, undefined, Number.NaN] }]}
        ariaLabel="CPU history"
        emptyText="Not measured yet"
      />,
    );
    const chart = screen.getByRole("img", { name: "CPU history" });
    expect(chart).toHaveTextContent("Not measured yet");
    expect(chart.querySelector("svg")).toBeNull();
  });

  it("draws an accessible line, area and end dot for a single series", () => {
    const { container } = render(
      <Sparkline series={[{ name: "Memory", values: [10, 20, 30] }]} ariaLabel="Memory used over time" />,
    );
    const chart = screen.getByRole("img", { name: "Memory used over time" });
    expect(chart.tagName.toLowerCase()).toBe("svg");
    expect(container.querySelectorAll("svg path")).toHaveLength(2);
    expect(container.querySelectorAll(".sys-spark-dot")).toHaveLength(1);
    // A single series does not need a legend.
    expect(screen.queryByText("Memory")).not.toBeInTheDocument();
  });

  it("draws several series on one chart with a legend", () => {
    const { container } = render(
      <Sparkline
        series={[
          { name: "In", values: [1, 2, 3] },
          { name: "Out", values: [3, 2, 1] },
        ]}
        ariaLabel="Network over time"
      />,
    );
    expect(screen.getByRole("img", { name: "Network over time" }).tagName.toLowerCase()).toBe("svg");
    expect(screen.getByText("In")).toBeInTheDocument();
    expect(screen.getByText("Out")).toBeInTheDocument();
    expect(container.querySelectorAll("svg path")).toHaveLength(4);
    expect(container.querySelectorAll(".sys-spark-dot")).toHaveLength(2);
  });

  it("keeps room for a dot when only one sample exists", () => {
    const { container } = render(<Sparkline series={[{ values: [42] }]} ariaLabel="Single sample" />);
    expect(screen.getByRole("img", { name: "Single sample" })).toBeInTheDocument();
    const dot = container.querySelector(".sys-spark-dot") as HTMLElement;
    expect(dot.style.left).toBe("50%");
  });
});

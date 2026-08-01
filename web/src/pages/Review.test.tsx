import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Review from "./Review";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const CONFIG = { ui: { time_format: "24hour" }, cameras: {}, camera_groups: {}, zones: {} };

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Review", () => {
  it("renders an empty default Last 24 Hours range without crashing", async () => {
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse(CONFIG);
      if (url === "/api/cameras") return jsonResponse([]);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Review />);

    expect(await screen.findByText("Last 24 Hours")).toBeInTheDocument();
    expect(await screen.findByText("No motion was recorded on this day.")).toBeInTheDocument();
    expect(await screen.findByText("No events were recorded on this day.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Events" })).toBeInTheDocument();
    expect(screen.getByText("0 events")).toBeInTheDocument();
  });

  it("shows the motion and events errors without leaving a loading skeleton", async () => {
    stubFetch((url) => {
      if (url === "/api/config") return jsonResponse(CONFIG);
      if (url === "/api/cameras") return jsonResponse([]);
      if (url === "/api/labels") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events?")) return jsonResponse({ message: "events are down" }, 500, "Internal Server Error");
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse({ message: "motion is down" }, 500, "Internal Server Error");
      throw new Error(`unexpected request ${url}`);
    });
    render(<Review />);

    expect(await screen.findByText("The motion cannot be read")).toBeInTheDocument();
    expect(await screen.findByText("The events cannot be read")).toBeInTheDocument();
    expect(screen.getByText("motion is down")).toBeInTheDocument();
    expect(screen.getByText("events are down")).toBeInTheDocument();
    // REVIEW-6: an error is a state of its own; no skeleton cards stay behind.
    expect(document.querySelectorAll(".ant-skeleton")).toHaveLength(0);
    expect(screen.queryByRole("status", { name: "Loading events" })).not.toBeInTheDocument();
  });
});

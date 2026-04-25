import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Review from "./Review";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Review", () => {
  it("renders an empty day without crashing", async () => {
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([]);
      if (url.startsWith("/api/recordings/summary")) return jsonResponse({});
      if (url.startsWith("/api/events?")) return jsonResponse([]);
      if (url.startsWith("/api/review/activity/motion?")) return jsonResponse([]);
      throw new Error(`unexpected request ${url}`);
    });
    render(<Review />);

    expect(await screen.findByText("No motion was recorded on this day.")).toBeInTheDocument();
    expect(await screen.findByText("No events were recorded on this day.")).toBeInTheDocument();
    expect(screen.getByText("Events")).toBeInTheDocument();
    expect(screen.getByText("0 events")).toBeInTheDocument();
  });

  it("shows the motion and events errors", async () => {
    stubFetch((url) => {
      if (url === "/api/cameras") return jsonResponse([]);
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
  });
});

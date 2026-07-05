import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import LogsPanel from "./LogsPanel";
import { richDetails, richOverview } from "../../test/systemFixtures";
import { stubAntdEnvironment } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LogsPanel", () => {
  it("shows upload activity, failed uploads, server history and the node log", () => {
    render(<LogsPanel overview={richOverview} details={richDetails} />);

    expect(screen.getByRole("heading", { name: "Activity & logs" })).toBeInTheDocument();
    expect(screen.getByText("2 recent uploads")).toBeInTheDocument();
    expect(screen.getByText("Upload activity")).toBeInTheDocument();
    expect(screen.getByText("Some recent uploads failed")).toBeInTheDocument();
    expect(screen.getByText("cam1: 503 slow down")).toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.getByText("sending")).toBeInTheDocument();
    expect(screen.getByText("clip_m64.ts")).toBeInTheDocument();
    expect(screen.getByText(/500 KB of 1\.0 MB/)).toBeInTheDocument();
    expect(screen.getByText(/attempt 2/)).toBeInTheDocument();
    expect(screen.getByLabelText("Upload progress for cam0")).toBeInTheDocument();

    expect(screen.getByText("cam0/2026/12/22/ok_m64.ts")).toBeInTheDocument();
    expect(screen.getByText("cam1/2026/12/22/fail_m64.ts")).toBeInTheDocument();
    expect(screen.getByText("ok")).toBeInTheDocument();
    expect(screen.getByText("failed")).toBeInTheDocument();
    expect(screen.getByText("503 slow down", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByText("attempt 3")).toBeInTheDocument();
    expect(screen.getByText("0.01 s")).toBeInTheDocument();
    expect(screen.getByText("1.2 MB")).toBeInTheDocument();

    expect(screen.getByText("Server stats history")).toBeInTheDocument();
    expect(screen.getByText("0.16.3-aerie")).toBeInTheDocument();
    expect(screen.getByText("24.0")).toBeInTheDocument();
    expect(screen.getByText("1.5")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Server stats history: camera and motion frames per second" })).toBeInTheDocument();
    expect(screen.getByText("Camera fps")).toBeInTheDocument();
    expect(screen.getByText("Motion fps")).toBeInTheDocument();

    expect(screen.getByText("Node log")).toBeInTheDocument();
    const pre = document.querySelector("pre.sys-log-pre");
    expect(pre?.textContent).toContain("Aerie logs to its standard error; see docker logs.");
    expect(screen.getByText(/1 line from \/api\/logs\/aerie/)).toBeInTheDocument();
  });

  it("shows honest unavailable states for overview, history and logs", () => {
    render(
      <LogsPanel
        overviewError="offline"
        details={{ history: [], recordingDays: [], historyError: "stats down", logsError: "log denied" }}
      />,
    );
    expect(screen.getByText("Upload activity is unavailable: offline")).toBeInTheDocument();
    expect(screen.getByText("Server stats history is unavailable: stats down")).toBeInTheDocument();
    expect(screen.getByText("The node log is unavailable: log denied")).toBeInTheDocument();
  });

  it("shows empty states before anything has happened", () => {
    render(
      <LogsPanel
        overview={{ ...richOverview, uploads: { cameras: [], in_progress: [], log: [] } }}
        details={{ history: [], recordingDays: [], logs: { lines: [], totalLines: 0 } }}
      />,
    );
    expect(screen.getByText("Nothing uploading right now.")).toBeInTheDocument();
    expect(screen.getByText("No uploads yet")).toBeInTheDocument();
    expect(screen.getByText(/No history samples yet\./)).toBeInTheDocument();
    expect(screen.getByText("The node returned an empty log.")).toBeInTheDocument();
  });
});

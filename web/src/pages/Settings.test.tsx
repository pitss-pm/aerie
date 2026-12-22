import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Settings from "./Settings";
import { makeDiscovery, makeRetention, makeSettings } from "./settings/testData";
import type { DiscoveryData } from "./settings/types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

function calls(fetchMock: ReturnType<typeof stubFetch>, url: string, method: string) {
  return fetchMock.mock.calls
    .filter(([u, init]) => u === url && (init?.method ?? "GET") === method)
    .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : undefined));
}

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Settings page", () => {
  it("renders the four tabs and loads storage first", async () => {
    const user = userEvent.setup();
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery") return jsonResponse(makeDiscovery({ last: undefined }));
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);

    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
    expect(screen.getByText("Changing settings needs api.token")).toBeInTheDocument();
    expect(screen.getByText("File size")).toBeInTheDocument();
    expect(await screen.findByText("How long video is kept")).toBeInTheDocument();
    expect(screen.getByText(/1,234 recordings, 1\.2 GB · 4\.0 GB of 10\.0 GB used in the account/)).toBeInTheDocument();
    expect(screen.getByText(/^Oldest video: /)).toBeInTheDocument();

    for (const name of [/Cameras/, /Storage/, /Memory/, /Features/]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }

    await user.click(screen.getByRole("tab", { name: /Memory/ }));
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    expect(screen.getByText("Recordings")).toBeInTheDocument();
    expect(screen.getByText("Memory for each camera")).toBeInTheDocument();
    expect(screen.getByText("What these settings add up to")).toBeInTheDocument();
    expect(screen.getByText(/128 MB of 512 MB in use · 8\.0 GB in the system, 4\.0 GB free/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Features/ }));
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Detection page/ })).toHaveAttribute("href", "#/detection");

    await user.click(screen.getByRole("tab", { name: /Cameras/ }));
    expect(await screen.findByText("Find cameras")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Search now$/ })).toBeEnabled();
    expect(await screen.findByText("Not searched since the last restart.")).toBeInTheDocument();
  });

  it("shows the restart notice when settings are not persistent", async () => {
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings({ persistent: false }));
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);
    expect(
      await screen.findByText("Changes here last until the next restart. Set node.settings_file to keep them."),
    ).toBeInTheDocument();
  });

  it("shows a settings error with retry while cameras still work", async () => {
    const user = userEvent.setup();
    let fail = true;
    stubFetch((url) => {
      if (url === "/api/aerie/settings") {
        if (fail) return jsonResponse({ message: "settings are down" }, 500, "Internal Server Error");
        return jsonResponse(makeSettings());
      }
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery") return jsonResponse(makeDiscovery({ last: undefined }));
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);

    expect(await screen.findByText("Settings could not be read")).toBeInTheDocument();
    expect(screen.getByText("settings are down")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Cameras/ }));
    expect(await screen.findByText("Find cameras")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Storage/ }));
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
  });

  it("opens the tab from a deep link and keeps the URL hash in step", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings?tab=features");
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery") return jsonResponse(makeDiscovery());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);

    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Features/ })).toHaveAttribute("aria-selected", "true");
    expect(window.location.hash).toBe("#/settings?tab=features");

    await user.click(screen.getByRole("tab", { name: /Memory/ }));
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?tab=memory");
    expect(screen.getByRole("tab", { name: /Memory/ })).toHaveAttribute("aria-selected", "true");
  });

  it("refreshes only system figures while the rate is zero and keeps typed drafts", async () => {
    vi.useFakeTimers();
    const base = makeSettings().system;
    let settingsCalls = 0;
    const fetchMock = stubFetch((url) => {
      if (url === "/api/aerie/settings") {
        settingsCalls += 1;
        if (settingsCalls === 1) return jsonResponse(makeSettings({ system: { ...base, rate: 0 } }));
        if (settingsCalls === 2) return jsonResponse(makeSettings({ system: { ...base, rate: 0 } }));
        if (settingsCalls === 3) return jsonResponse({ message: "temporary failure" }, 500, "Internal Server Error");
        return jsonResponse(makeSettings({ system: { ...base, rate: 2_000_000 } }));
      }
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Where recordings are stored")).toBeInTheDocument();
    expect(screen.getByText("Waiting for camera data to estimate.")).toBeInTheDocument();
    expect(settingsCalls).toBe(1);

    const minSize = screen.getByLabelText("Smallest file to upload");
    fireEvent.change(minSize, { target: { value: "16" } });
    expect(minSize).toHaveValue("16");

    // 4 s later the second read still has no rate: retry again, keeping the draft.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(settingsCalls).toBe(2);
    expect(minSize).toHaveValue("16");
    expect(screen.getByText("Waiting for camera data to estimate.")).toBeInTheDocument();

    // A failing background read stays silent: no page error, draft intact, re-arms.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(settingsCalls).toBe(3);
    expect(screen.queryByText("Settings could not be read")).not.toBeInTheDocument();
    expect(minSize).toHaveValue("16");
    expect(screen.getByText("Waiting for camera data to estimate.")).toBeInTheDocument();

    // The next read brings a rate; the summary and effect update, the draft stays.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(settingsCalls).toBe(4);
    expect(minSize).toHaveValue("16");
    expect(screen.getByText(/2 cameras send 2\.00 MB a second/)).toBeInTheDocument();
    expect(screen.getByText(/Video reaches storage about 17 seconds after it was recorded/)).toBeInTheDocument();
    expect(screen.getByText(/video reaches storage later/)).toBeInTheDocument();
    expect(screen.queryByText("Settings could not be read")).not.toBeInTheDocument();

    // Once the rate is known no more background reads are scheduled.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(settingsCalls).toBe(4);
    expect(calls(fetchMock, "/api/aerie/retention", "GET").length).toBeGreaterThan(0);
  });

  it("shows the summary on Storage and Features but not on Cameras", async () => {
    const user = userEvent.setup();
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery") return jsonResponse(makeDiscovery());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);

    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
    expect(screen.getAllByText("What these settings add up to")).toHaveLength(1);

    const minSize = screen.getByLabelText("Smallest file to upload");
    await user.clear(minSize);
    await user.type(minSize, "16");
    expect(await screen.findByText(/Video reaches storage about 17 seconds after it was recorded/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Memory/ }));
    await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    expect(screen.getByText("What these settings add up to")).toBeInTheDocument();
    expect(screen.getByText(/Video reaches storage about 8 seconds after it was recorded/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Features/ }));
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    expect(screen.getByText("What these settings add up to")).toBeInTheDocument();
    expect(screen.getByText(/Video reaches storage about 8 seconds after it was recorded/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Cameras/ }));
    expect(await screen.findByText("Find cameras")).toBeInTheDocument();
    expect(screen.queryByText("What these settings add up to")).not.toBeInTheDocument();
  });

  it("keeps retention usable when the settings read fails", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings") return jsonResponse({ message: "settings are down" }, 500, "Internal Server Error");
      if (url === "/api/aerie/retention" && (!init || init.method === "GET")) {
        return jsonResponse(makeRetention({ enabled: false, days: 30 }));
      }
      if (url === "/api/aerie/retention/preview" && init?.method === "POST") {
        return jsonResponse({ recordings: 0, bytes: 0, cameras: {} });
      }
      if (url === "/api/aerie/retention" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url} ${init?.method}`);
    });
    render(<Settings />);

    expect(await screen.findByText("Settings could not be read")).toBeInTheDocument();
    expect(screen.getByText("settings are down")).toBeInTheDocument();
    expect(await screen.findByText("Settings are not available right now.")).toBeInTheDocument();
    expect(await screen.findByText("How long video is kept")).toBeInTheDocument();
    expect(screen.queryByText("Where recordings are stored")).not.toBeInTheDocument();

    const days = await screen.findByLabelText("Keep video for");
    await user.clear(days);
    await user.type(days, "14");
    const retentionCard = screen.getByText("How long video is kept").closest(".ant-card") as HTMLElement;
    await user.click(within(retentionCard).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/retention", "PUT")).toEqual([
        {
          settings: { enabled: false, days: 14, quiet_days: 0, max_size: 0, min_free: 0, camera_days: {} },
          confirmed: false,
        },
      ]),
    );
    expect(await screen.findByText("Saved. Nothing will be deleted.")).toBeInTheDocument();
  });

  it("asks before leaving a tab with unsaved changes", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings");
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);

    const minSize = await screen.findByLabelText("Smallest file to upload");
    await user.clear(minSize);
    await user.type(minSize, "16");

    await user.click(screen.getByRole("tab", { name: /Features/ }));
    expect(await screen.findByText("You have unsaved changes.")).toBeInTheDocument();
    expect(screen.queryByText("Detection has its own page")).not.toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");
    expect(window.location.hash).toBe("#/settings");

    await user.click(screen.getByRole("tab", { name: /Features/ }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?tab=features");
  });

  it("Features shows a read-only detection summary and links to the Detection page", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url) => {
      if (url === "/api/aerie/settings") {
        return jsonResponse(
          makeSettings({
            extras: {
              enabled: false,
              motion: false,
              detection: true,
              events: false,
              types: { motion: false, person: false, car: true },
              cameras: { front: false, garden: true },
            },
          }),
        );
      }
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);
    await user.click(await screen.findByRole("tab", { name: /Features/ }));

    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    expect(screen.getByText(/Detection switches moved to a dedicated control center/)).toBeInTheDocument();
    const summary = screen.getByRole("list", { name: "Detection status summary" });
    const item = (label: string) => within(summary).getByText(label).closest('[role="listitem"]') as HTMLElement;
    expect(within(item("Detection")).getByText("Off")).toBeInTheDocument();
    expect(within(item("Motion")).getByText("Off")).toBeInTheDocument();
    expect(within(item("Follow what moves")).getByText("On")).toBeInTheDocument();
    expect(within(item("Keep events")).getByText("Off")).toBeInTheDocument();
    expect(within(item("Detection types")).getByText("1 enabled type")).toBeInTheDocument();
    expect(within(item("Cameras")).getByText("2 cameras · 1 off")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: /Open Detection page/ });
    expect(link).toHaveAttribute("href", "#/detection");
    expect(link).toHaveClass("settings-detection-open");
    // No detection switches or saves are left in Settings.
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/extras", "PUT")).toEqual([]);
    expect(screen.getByText("What these settings add up to")).toBeInTheDocument();
  });
});

describe("Cameras discovery tab", () => {
  function discoveryFetch(disco: { current: DiscoveryData }) {
    return stubFetch((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/settings" && method === "GET") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention" && method === "GET") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery" && method === "GET") return jsonResponse(disco.current);
      if (url === "/api/aerie/discovery" && method === "POST") {
        const body = JSON.parse(String(init?.body));
        if (body.action === "auto") disco.current = { ...disco.current, auto: body.on };
        if (body.action === "scan") disco.current = { ...disco.current, scanning: true };
        if (body.action === "add") {
          const f = disco.current.found.find((x) => x.address === body.camera);
          disco.current = {
            ...disco.current,
            found: disco.current.found.filter((x) => x.address !== body.camera),
            added: [...disco.current.added, { name: "cam-new", address: f?.address ?? body.camera, like: f?.like ?? "front" }],
          };
        }
        if (body.action === "remove") {
          disco.current = { ...disco.current, added: disco.current.added.filter((x) => x.name !== body.camera) };
        }
        return jsonResponse({ success: true });
      }
      throw new Error(`unexpected request ${method} ${url}`);
    });
  }

  const initial = () =>
    makeDiscovery({
      last: "2026-12-22T10:00:00Z",
      found: [
        { address: "192.168.1.50:554", like: "front" },
        { address: "192.168.1.51:554", like: "front", problem: "no video" },
      ],
      added: [{ name: "cam-old", address: "10.0.0.9:554", like: "front" }],
    });

  it("lists found and added cameras, adds, removes, toggles auto and scans", async () => {
    const user = userEvent.setup();
    const disco = { current: initial() };
    const fetchMock = discoveryFetch(disco);
    render(<Settings />);

    await user.click(await screen.findByRole("tab", { name: /Cameras/ }));
    expect(await screen.findByText("Found, not added")).toBeInTheDocument();
    expect(screen.getByText("192.168.1.50:554")).toBeInTheDocument();
    expect(screen.getByText("Looks like front")).toBeInTheDocument();
    expect(screen.getByText("192.168.1.51:554")).toBeInTheDocument();
    expect(screen.getByText("No video")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Add$/ })).toHaveLength(1);
    expect(screen.getByText("Added by searching")).toBeInTheDocument();
    expect(screen.getByText("Removing one keeps its recordings, and it is not added again.")).toBeInTheDocument();
    expect(screen.getByText("10.0.0.9:554 · set up like front")).toBeInTheDocument();
    expect(screen.getByText(/Last searched at .* 2 found\./)).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Add new cameras automatically" }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/discovery", "POST")).toContainEqual({ action: "auto", on: true }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("switch", { name: "Add new cameras automatically" })).toBeChecked());

    await user.click(screen.getByRole("button", { name: /Add$/ }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/discovery", "POST")).toContainEqual({ action: "add", camera: "192.168.1.50:554" }));
    expect(await screen.findByText("Added.")).toBeInTheDocument();
    expect(await screen.findByText("cam-new")).toBeInTheDocument();
    expect(screen.queryByText("Looks like front")).not.toBeInTheDocument();

    const oldRow = screen.getByText("cam-old").closest(".discovery-row") as HTMLElement;
    await user.click(within(oldRow).getByRole("button", { name: /Remove$/ }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/discovery", "POST")).toContainEqual({ action: "remove", camera: "cam-old" }));
    expect(await screen.findByText("Removed.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("cam-old")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Search now$/ }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/discovery", "POST")).toContainEqual({ action: "scan" }));
    expect(await screen.findByText("Searching your network…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Search now$/ })).toBeDisabled();
  });

  it("adds a camera manually and renames a camera", async () => {
    const user = userEvent.setup();
    let cameras = ["front", "garden"];
    const fetchMock = stubFetch((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/settings" && method === "GET") return jsonResponse(makeSettings());
      if (url === "/api/aerie/retention" && method === "GET") return jsonResponse(makeRetention());
      if (url === "/api/aerie/discovery" && method === "GET") return jsonResponse(makeDiscovery({ cameras: [...cameras] }));
      if (url === "/api/aerie/cameras" && method === "POST") {
        const body = JSON.parse(String(init?.body));
        cameras = [...cameras, body.name];
        return jsonResponse({ success: true });
      }
      if (url === "/api/aerie/cameras/garden" && method === "PUT") {
        const body = JSON.parse(String(init?.body));
        cameras = cameras.map((name) => (name === "garden" ? body.name : name));
        return jsonResponse({ success: true });
      }
      throw new Error(`unexpected request ${method} ${url}`);
    });
    render(<Settings />);
    await user.click(await screen.findByRole("tab", { name: /Cameras/ }));

    await user.type(await screen.findByLabelText("Camera name"), "gate");
    await user.type(screen.getByLabelText("Camera URL"), "rtsp://10.0.0.9/live");
    await user.click(screen.getByRole("button", { name: /Add camera/ }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/cameras", "POST")).toContainEqual({
        name: "gate",
        url: "rtsp://10.0.0.9/live",
        like: "",
      }),
    );
    expect(await screen.findByText("Camera added.")).toBeInTheDocument();
    expect(await screen.findByText("gate")).toBeInTheDocument();
    expect(cameras).toContain("gate");

    const row = screen.getByText("garden").closest(".discovery-row") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: /Rename/ }));
    const nameInput = screen.getByLabelText("New name for garden");
    await user.clear(nameInput);
    await user.type(nameInput, "yard");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/cameras/garden", "PUT")).toContainEqual({ name: "yard" }));
    expect(await screen.findByText(/Renamed to yard/)).toBeInTheDocument();
    expect(await screen.findByText("yard")).toBeInTheDocument();
    expect(screen.queryByText("garden")).toBeNull();
  });

  it("shows the API error when a discovery action is refused", async () => {
    const user = userEvent.setup();
    stubFetch((url, init) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/discovery" && (!init || init.method === "GET")) return jsonResponse(initial());
      if (url === "/api/aerie/discovery" && init?.method === "POST") {
        return jsonResponse({ message: "Set api.token to change settings here." }, 403, "Forbidden");
      }
      throw new Error(`unexpected request ${url}`);
    });
    render(<Settings />);
    await user.click(await screen.findByRole("tab", { name: /Cameras/ }));
    await user.click(await screen.findByRole("button", { name: /Search now$/ }));
    expect(await screen.findByText("Set api.token to change settings here.")).toBeInTheDocument();
  });

  it("shows an error when discovery cannot be read", async () => {
    stubFetch((url) => {
      if (url === "/api/aerie/settings") return jsonResponse(makeSettings());
      if (url === "/api/aerie/discovery") return jsonResponse({ message: "discovery is down" }, 500, "Internal Server Error");
      throw new Error(`unexpected request ${url}`);
    });
    const user = userEvent.setup();
    render(<Settings />);
    await user.click(await screen.findByRole("tab", { name: /Cameras/ }));
    expect(await screen.findByText("Cameras cannot be listed")).toBeInTheDocument();
    expect(screen.getByText("discovery is down")).toBeInTheDocument();
  });
});

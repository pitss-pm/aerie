import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HashRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import Settings from "./Settings";
import { makeConfig, makeDiscovery, makeRetention, makeSettings } from "./settings/testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

function stubSettingsFetch() {
  return stubFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (url === "/api/aerie/settings" && method === "GET") return jsonResponse(makeSettings());
    if (url === "/api/aerie/retention" && method === "GET") return jsonResponse(makeRetention());
    if (url === "/api/aerie/discovery" && method === "GET") return jsonResponse(makeDiscovery());
    if (url === "/api/config" && method === "GET") return jsonResponse(makeConfig());
    if (url === "/api/users") return jsonResponse([{ username: "admin", role: "admin" }]);
    if (url === "/api/profile") return jsonResponse({ username: "admin", role: "admin" });
    if (url === "/api/labels") return jsonResponse(["person", "car"]);
    if (url === "/api/health") return jsonResponse({ status: "ok", node: "lab" });
    if (url === "/api/version") {
      return { status: 200, ok: true, statusText: "OK", text: async () => "0.16.3-aerie" } as unknown as Response;
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
}

function Harness() {
  return (
    <HashRouter>
      <nav>
        <Link to="/settings?tab=storage">router-storage</Link>
        <Link to="/settings?tab=memory">router-memory</Link>
        <Link to="/settings">router-settings</Link>
        <Link to="/settings?tab=features">router-features</Link>
        <Link to="/settings#memory">router-static-memory</Link>
      </nav>
      <Routes>
        <Route path="/settings" element={<Settings />} />
        <Route path="/memory" element={<Navigate to="/settings?tab=memory" replace />} />
        <Route path="/features" element={<Navigate to="/settings?tab=features" replace />} />
        <Route path="*" element={<div>other page</div>} />
      </Routes>
    </HashRouter>
  );
}

const panel = () => document.querySelector(".settings-panel") as HTMLElement;

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/aerie/#/settings");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Settings with the React Router hash history", () => {
  it("sets Settings - Aerie while mounted and restores the previous title on unmount", async () => {
    stubSettingsFetch();
    document.title = "Aerie";
    const view = render(<Harness />);
    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
    expect(document.title).toBe("Settings - Aerie");
    view.unmount();
    expect(document.title).toBe("Aerie");
  });

  it("keeps the visible panel and tab selection in step with in-app router navigation", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings?tab=memory");
    stubSettingsFetch();
    render(<Harness />);

    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    expect(panel().id).toBe("settings-panel-memory");
    expect(screen.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");

    // pushState navigation (what StatusBar's Link does): URL changes to storage.
    await user.click(screen.getByRole("link", { name: "router-storage" }));
    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=storage"));
    expect(panel().id).toBe("settings-panel-storage");
    expect(screen.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");

    // Same-view navigation keeps the panel and URL consistent.
    await user.click(screen.getByRole("link", { name: "router-memory" }));
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=memory"));
    expect(panel().id).toBe("settings-panel-memory");

    // Direct navigation to the bare settings route shows storage, not the old view.
    await user.click(screen.getByRole("link", { name: "router-features" }));
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "router-settings" }));
    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings"));
    expect(panel().id).toBe("settings-panel-storage");
    expect(screen.getByRole("tab", { name: "Storage" })).toHaveAttribute("aria-selected", "true");
  });

  it("asks before router navigation discards unsaved drafts and keeps the URL with the visible view", async () => {
    const user = userEvent.setup();
    stubSettingsFetch();
    render(<Harness />);

    const minSize = await screen.findByLabelText("Smallest file to upload");
    await user.clear(minSize);
    await user.type(minSize, "16");
    expect(minSize).toHaveValue("16");

    await user.click(screen.getByRole("link", { name: "router-features" }));
    expect(await screen.findByText("You have unsaved changes.")).toBeInTheDocument();
    // The old view stays mounted (draft intact) and the URL is put back to match it.
    expect(panel().id).toBe("settings-panel-storage");
    expect(window.location.hash).toBe("#/settings");
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");
    expect(screen.queryByText("Detection has its own page")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");
    expect(window.location.hash).toBe("#/settings");

    await user.click(screen.getByRole("link", { name: "router-features" }));
    await user.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=features"));
    expect(panel().id).toBe("settings-panel-features");
    expect(screen.getByRole("tab", { name: "Features" })).toHaveAttribute("aria-selected", "true");
  });

  it("normalises static trailing fragments and static routes to the canonical deep link", async () => {
    stubSettingsFetch();
    window.history.replaceState(null, "", "/aerie/#/settings#features");
    const first = render(<Harness />);
    expect(await screen.findByText("Detection has its own page")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=features"));
    expect(panel().id).toBe("settings-panel-features");
    first.unmount();

    window.history.replaceState(null, "", "/aerie/#memory");
    render(<Harness />);
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=memory"));
    expect(panel().id).toBe("settings-panel-memory");
  });

  it("normalises a static trailing fragment reached by in-app navigation from another tab", async () => {
    const user = userEvent.setup();
    stubSettingsFetch();
    window.history.replaceState(null, "", "/aerie/#/settings?tab=storage");
    render(<Harness />);
    expect(await screen.findByText("Where recordings are stored")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "router-static-memory" }));
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe("#/settings?tab=memory"));
    expect(panel().id).toBe("settings-panel-memory");
    expect(screen.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
  });

  it("implements roving tabindex, arrow keys and valid aria-controls on the tab list", async () => {
    stubSettingsFetch();
    window.history.replaceState(null, "", "/aerie/#/settings");
    render(<Harness />);
    await screen.findByText("Where recordings are stored");

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(13);
    for (const tab of tabs) {
      const active = tab.getAttribute("aria-selected") === "true";
      expect(tab).toHaveAttribute("tabindex", active ? "0" : "-1");
      const controls = tab.getAttribute("aria-controls");
      if (active) {
        expect(controls).toBe(`settings-panel-${tab.id.replace("settings-tab-", "")}`);
        expect(document.getElementById(controls!)).toBe(panel());
      } else {
        expect(controls).toBeNull();
      }
    }

    const storage = screen.getByRole("tab", { name: "Storage" });
    storage.focus();
    fireEvent.keyDown(storage, { key: "ArrowRight" });
    expect(await screen.findByText("Memory for video")).toBeInTheDocument();
    expect(panel().id).toBe("settings-panel-memory");
    expect(screen.getByRole("tab", { name: "Memory" })).toHaveAttribute("aria-selected", "true");
    expect(window.location.hash).toBe("#/settings?tab=memory");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Memory" }));

    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(await screen.findByText("Snapshot configuration")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Plus" }));

    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(await screen.findByText("Find cameras")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Cameras" }));

    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(await screen.findByText("Snapshot configuration")).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Plus" }));

    expect(window.location.hash).toBe("#/settings?page=plus");
  });
});

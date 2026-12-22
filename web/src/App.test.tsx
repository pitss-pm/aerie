import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { ThemeProvider } from "./theme";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "./test/helpers";
import { makeBarOverview } from "./test/statusbar";

function stubShellFetch() {
  return stubFetch((url) => {
    if (url === "/api/aerie/overview") return jsonResponse(makeBarOverview());
    if (url === "/api/health") return jsonResponse({ status: "ok", node: "homeserver" });
    if (url === "/api/cameras") return jsonResponse([]);
    if (url === "/api/labels") return jsonResponse([]);
    if (url === "/api/config") return jsonResponse({});
    if (url === "/api/aerie/faces") return jsonResponse({ people: [] });
    if (url.startsWith("/api/events")) return jsonResponse([]);
    return jsonResponse({});
  });
}

function stubViewport(narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow && query.includes("max-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function renderApp(initial = "/") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[initial]}>
        <App />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  stubViewport(false);
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("App shell", () => {
  it("renders the fixed rail with all ten nav links, active state and landmarks", async () => {
    stubShellFetch();
    renderApp("/");
    await flush();

    expect(screen.getByRole("link", { name: "Aerie" })).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual([
      "Live",
      "Events",
      "Playback",
      "Review",
      "Detection",
      "Faces",
      "Workflows",
      "System",
      "Mesh",
      "Settings",
    ]);
    expect(links.map((l) => l.textContent)).toEqual([
      "Live",
      "Events",
      "Playback",
      "Review",
      "Detection",
      "Faces",
      "Workflows",
      "System",
      "Mesh",
      "Settings",
    ]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
    expect(links[0]).toHaveClass("ant-menu-item-selected");
    expect(links[1]).not.toHaveAttribute("aria-current");

    // Header controls: theme menu and sign out.
    expect(screen.getByRole("button", { name: /Theme: system\. Change theme/ })).toBeVisible();
    const signOut = screen.getByRole("link", { name: "Sign out" });
    expect(signOut).toHaveAttribute("href", "/api/logout");
    expect(document.querySelector(".header")).toBeInTheDocument();

    // Skip link is the first focusable element and points at the main pane.
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(skip).toHaveAttribute("href", "#main");
    const main = document.getElementById("main");
    expect(main).toHaveAttribute("tabindex", "-1");

    // Status bar is mounted on the page.
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "System status");
    expect(screen.getByText("Google Drive 110 GB of 5.5 TB ↑ 0 KB/s")).toBeInTheDocument();
    // No hamburger on desktop.
    expect(screen.queryByRole("button", { name: "Menu" })).not.toBeInTheDocument();
  });

  it("leaves out the shell chrome but keeps the page when shown inside a frame", async () => {
    stubShellFetch();
    // A UI served from nvr.ui_dir frames the app (menu.js), so self and top differ.
    const top = Object.getOwnPropertyDescriptor(window, "top")!;
    const frame = { addEventListener() {}, removeEventListener() {} } as unknown as Window;
    Object.defineProperty(window, "top", { ...top, value: frame });
    try {
      renderApp("/events");
    } finally {
      // Only the first render decides; put the window back for everything after.
      Object.defineProperty(window, "top", top);
    }

    expect(screen.queryByRole("link", { name: "Skip to content" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change theme/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign out" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "System status" })).not.toBeInTheDocument();
    expect(document.querySelector(".header")).not.toBeInTheDocument();
    expect(document.querySelector(".statusbar")).not.toBeInTheDocument();

    // The page itself still renders.
    expect(screen.getByRole("heading", { name: "Events" })).toBeInTheDocument();
  });

  it("marks the current page and navigates between routes without a full load", async () => {
    const user = userEvent.setup();
    stubShellFetch();
    renderApp("/");
    await flush();

    await user.click(screen.getByRole("link", { name: "Events" }));
    expect(await screen.findByRole("heading", { name: "Events" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Events" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Live" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "Events" })).toHaveClass("ant-menu-item-selected");

    await user.click(within(nav).getByRole("link", { name: "Detection" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Detection" })).toBeInTheDocument();
    expect(document.title).toBe("Detection - Aerie");
    expect(within(nav).getByRole("link", { name: "Detection" })).toHaveAttribute("aria-current", "page");

    await user.click(within(nav).getByRole("link", { name: "Faces" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Face library" })).toBeInTheDocument();
    expect(document.title).toBe("Faces - Aerie");
    expect(within(nav).getByRole("link", { name: "Faces" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Detection" })).not.toHaveAttribute("aria-current");
  });

  it("keeps the Faces nav item active on person deep links inside the shell", async () => {
    stubShellFetch();
    renderApp("/faces?person=p1");
    await flush();

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Faces" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Faces" })).toHaveClass("ant-menu-item-selected");
    expect(document.title).toBe("Faces - Aerie");
  });

  it("focuses the main pane from the skip link without changing the route", async () => {
    const user = userEvent.setup();
    stubShellFetch();
    renderApp("/events");
    await flush();

    const before = window.location.hash;
    await user.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(document.getElementById("main")).toHaveFocus();
    expect(window.location.hash).toBe(before);
  });

  it("opens the theme menu with Light, Dark and System and applies the choice", async () => {
    const user = userEvent.setup();
    stubShellFetch();
    renderApp("/");
    await flush();

    const trigger = screen.getByRole("button", { name: /Theme: system\. Change theme/ });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const light = await screen.findByRole("menuitem", { name: "Light" });
    const dark = screen.getByRole("menuitem", { name: "Dark" });
    const system = screen.getByRole("menuitem", { name: "System" });
    expect(light).toBeInTheDocument();
    expect(dark).toBeInTheDocument();
    expect(system).toBeInTheDocument();
    // The current mode carries the selected class and visible check mark.
    expect(system.querySelector(".theme-option")).toHaveClass("selected");
    expect(light.querySelector(".theme-option")).not.toHaveClass("selected");

    await user.click(dark);
    await waitFor(() => expect(localStorage.getItem("aerie-ui-theme")).toBe("dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByRole("button", { name: /Theme: dark\. Change theme/ })).toBeInTheDocument();

    // Reopen and choose Light.
    await user.click(screen.getByRole("button", { name: /Theme: dark\. Change theme/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Light" }));
    await waitFor(() => expect(localStorage.getItem("aerie-ui-theme")).toBe("light"));
    expect(document.documentElement.dataset.theme).toBe("light");

    // The same menu picks the accent, keeping the mode.
    await user.click(screen.getByRole("button", { name: /Theme: light\. Change theme/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Violet" }));
    await waitFor(() => expect(document.documentElement.dataset.accent).toBe("violet"));
    expect(localStorage.getItem("aerie-ui-theme")).toBe('{"theme":"light","colorScheme":"violet"}');
  });

  it("shows the hamburger and drawer on a narrow viewport with aria-expanded", async () => {
    const user = userEvent.setup();
    stubViewport(true);
    stubShellFetch();
    renderApp("/");
    await flush();

    expect(screen.queryByRole("navigation", { name: "Main navigation" })).not.toBeInTheDocument();
    const hamburger = screen.getByRole("button", { name: "Menu" });
    expect(hamburger).toHaveAttribute("aria-expanded", "false");
    expect(hamburger).toHaveAttribute("aria-controls", "app-nav-drawer");
    // Brand wordmark is in the header on phones.
    expect(screen.getByRole("link", { name: "Aerie" })).toBeVisible();

    await user.click(hamburger);
    expect(hamburger).toHaveAttribute("aria-expanded", "true");
    const drawer = await screen.findByRole("dialog");
    const nav = within(drawer).getByRole("navigation", { name: "Main navigation" });
    expect(nav).toHaveAttribute("id", "app-nav-drawer");
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Live",
      "Events",
      "Playback",
      "Review",
      "Detection",
      "Faces",
      "Workflows",
      "System",
      "Mesh",
      "Settings",
    ]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
    // Drawer title has the brand wordmark (not a second Aerie link).
    expect(within(drawer).getByText("Aerie")).toBeInTheDocument();

    await user.click(within(nav).getByRole("link", { name: "Events" }));
    expect(await screen.findByRole("heading", { name: "Events" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("renders a styled not-found page inside the shell and links back to Live", async () => {
    const user = userEvent.setup();
    stubShellFetch();
    renderApp("/does-not-exist");
    await flush();

    expect(screen.getByRole("heading", { name: "Nothing here." })).toBeInTheDocument();
    expect(screen.getByText("This page does not exist.")).toBeInTheDocument();
    expect(document.title).toBe("Page not found - Aerie");
    // The shell stays around the not-found content.
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Go to Live" }));
    expect(await screen.findByText("No cameras in the pool.")).toBeInTheDocument();
    expect(document.title).toBe("Live - Aerie");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Live" })).toHaveAttribute("aria-current", "page");
  });

  it("resets the page scroll pane when the route changes", async () => {
    const user = userEvent.setup();
    stubShellFetch();
    renderApp("/");
    await flush();
    const main = document.getElementById("main")!;
    main.scrollTop = 400;
    expect(main.scrollTop).toBe(400);
    await user.click(screen.getByRole("link", { name: "Events" }));
    await screen.findByRole("heading", { name: "Events" });
    expect(main.scrollTop).toBe(0);
  });
});

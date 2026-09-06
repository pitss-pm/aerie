import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider, parseStoredTheme, storedTheme, useTheme } from "./theme";
import { stubAntdEnvironment } from "./test/helpers";
import indexHtml from "../index.html?raw";

function Probe() {
  const { mode, dark, setMode } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="dark">{String(dark)}</span>
      <button onClick={() => setMode("light")}>light</button>
      <button onClick={() => setMode("dark")}>dark</button>
      <button onClick={() => setMode("system")}>system</button>
    </div>
  );
}

function stubSystem(dark: boolean) {
  let matches = dark;
  const listeners: Array<(e: { matches: boolean }) => void> = [];
  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.push(fn),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", vi.fn(() => mql));
  return {
    set(next: boolean) {
      matches = next;
      for (const fn of listeners) fn({ matches: next });
    },
  };
}

beforeEach(() => {
  stubAntdEnvironment();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("parseStoredTheme", () => {
  it("accepts plain modes and the JSON value", () => {
    expect(parseStoredTheme("light")).toBe("light");
    expect(parseStoredTheme("dark")).toBe("dark");
    expect(parseStoredTheme("system")).toBe("system");
    expect(parseStoredTheme('{"theme":"dark","colorScheme":"blue"}')).toBe("dark");
    expect(parseStoredTheme(' { "theme" : "light" } ')).toBe("light");
    expect(parseStoredTheme('{"theme":"system"}')).toBe("system");
  });

  it("ignores empty, malformed and unknown values", () => {
    expect(parseStoredTheme(null)).toBeNull();
    expect(parseStoredTheme(undefined)).toBeNull();
    expect(parseStoredTheme("")).toBeNull();
    expect(parseStoredTheme("sepia")).toBeNull();
    expect(parseStoredTheme("{not json")).toBeNull();
    expect(parseStoredTheme('{"theme":"blue"}')).toBeNull();
    expect(parseStoredTheme('["dark"]')).toBeNull();
  });
});

describe("storedTheme", () => {
  it("prefers aerie-ui-theme, then the aerie-ui-theme JSON, then system", () => {
    expect(storedTheme()).toBe("system");
    localStorage.setItem("aerie-ui-theme", JSON.stringify({ theme: "dark", colorScheme: "blue" }));
    expect(storedTheme()).toBe("dark");
    localStorage.setItem("aerie-ui-theme", "light");
    expect(storedTheme()).toBe("light");
    // An invalid aerie value falls through to the alternate key.
    localStorage.setItem("aerie-ui-theme", "nonsense");
    expect(storedTheme()).toBe("dark");
  });

  it("does not throw when localStorage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    expect(storedTheme()).toBe("system");
    expect(() => render(<ThemeProvider><Probe /></ThemeProvider>)).not.toThrow();
  });
});

describe("ThemeProvider", () => {
  it("follows the system preference by default and reacts to changes", () => {
    const system = stubSystem(true);
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByTestId("mode")).toHaveTextContent("system");
    expect(screen.getByTestId("dark")).toHaveTextContent("true");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");

    act(() => system.set(false));
    expect(screen.getByTestId("dark")).toHaveTextContent("false");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("honours the alternate JSON key on first load", () => {
    stubSystem(false);
    localStorage.setItem("aerie-ui-theme", JSON.stringify({ theme: "dark", colorScheme: "default" }));
    render(<ThemeProvider><Probe /></ThemeProvider>);
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
    expect(screen.getByTestId("dark")).toHaveTextContent("true");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("persists an explicit light, dark or system choice under aerie-ui-theme", async () => {
    const user = userEvent.setup();
    const system = stubSystem(true);
    render(<ThemeProvider><Probe /></ThemeProvider>);

    await user.click(screen.getByRole("button", { name: "light" }));
    expect(localStorage.getItem("aerie-ui-theme")).toBe("light");
    expect(screen.getByTestId("mode")).toHaveTextContent("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    // System changes do not override an explicit choice.
    act(() => system.set(false));
    act(() => system.set(true));
    expect(document.documentElement.dataset.theme).toBe("light");

    await user.click(screen.getByRole("button", { name: "dark" }));
    expect(localStorage.getItem("aerie-ui-theme")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    await user.click(screen.getByRole("button", { name: "system" }));
    expect(localStorage.getItem("aerie-ui-theme")).toBe("system");
    expect(screen.getByTestId("mode")).toHaveTextContent("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("still changes theme when localStorage.setItem throws", async () => {
    const user = userEvent.setup();
    stubSystem(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    render(<ThemeProvider><Probe /></ThemeProvider>);
    await user.click(screen.getByRole("button", { name: "dark" }));
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("updates meta theme-color with the resolved theme", async () => {
    const user = userEvent.setup();
    stubSystem(false);
    const light = document.createElement("meta");
    light.setAttribute("name", "theme-color");
    light.setAttribute("content", "#f4f6f9");
    const dark = light.cloneNode() as HTMLMetaElement;
    document.head.append(light, dark);
    try {
      render(<ThemeProvider><Probe /></ThemeProvider>);
      expect(light.getAttribute("content")).toBe("#f4f6f9");
      await user.click(screen.getByRole("button", { name: "dark" }));
      expect(light.getAttribute("content")).toBe("#0b1220");
      expect(dark.getAttribute("content")).toBe("#0b1220");
    } finally {
      light.remove();
      dark.remove();
    }
  });
});

describe("index.html pre-paint theme", () => {
  it("has theme-color metas and an inline script that runs before the app", () => {
    expect(indexHtml).toContain('name="theme-color"');
    expect(indexHtml).toContain('content="#f4f6f9"');
    expect(indexHtml).toContain('content="#0b1220"');
    expect(indexHtml).toContain('localStorage.getItem("aerie-ui-theme")');
    expect(indexHtml).toContain('localStorage.getItem("aerie-ui-theme")');
    expect(indexHtml).toContain("JSON.parse");
    expect(indexHtml).toContain("dataset.theme");
    // The script is in the head, before the module bundle.
    expect(indexHtml.indexOf("dataset.theme")).toBeLessThan(indexHtml.indexOf('type="module"'));
  });
});

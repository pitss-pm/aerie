import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfigProvider, theme as antd } from "antd";

// Theme is light, dark or what the system says. The static UI's key is still
// read, so both UIs agree on the theme; the static UI stores JSON
// ({"theme":"dark","colorScheme":"..."}) under aerie-ui-theme, while Aerie
// writes the plain mode under aerie-ui-theme for the static pages to read.
export type Mode = "light" | "dark" | "system";
type Theme = { mode: Mode; setMode: (mode: Mode) => void; dark: boolean };

const Ctx = createContext<Theme>({ mode: "system", setMode: () => {}, dark: false });
export const THEME_KEY = "aerie-ui-theme";
export const ALT_THEME_KEY = "aerie-ui-theme";

function safeGet(key: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode, sandboxed frame); the choice
    // still applies for this page.
  }
}

// parseStoredTheme accepts a plain mode and the JSON value.
export function parseStoredTheme(raw: string | null | undefined): Mode | null {
  if (!raw) return null;
  const text = raw.trim();
  if (text === "light" || text === "dark" || text === "system") return text;
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as { theme?: unknown };
      if (parsed && (parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system")) {
        return parsed.theme;
      }
    } catch {
      // A malformed value is ignored; the other key or the system decides.
    }
  }
  return null;
}

export function storedTheme(): Mode {
  return parseStoredTheme(safeGet(THEME_KEY)) || parseStoredTheme(safeGet(ALT_THEME_KEY)) || "system";
}

function systemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(storedTheme);
  const [system, setSystem] = useState<boolean>(systemDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystem(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);

  const dark = mode === "dark" || (mode === "system" && system);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.setAttribute("content", dark ? "#0b1220" : "#f4f6f9");
    }
  }, [dark]);

  const theme = useMemo<Theme>(
    () => ({
      mode,
      dark,
      setMode: (m) => {
        setModeState(m);
        safeSet(THEME_KEY, m);
      },
    }),
    [mode, dark],
  );

  return (
    <Ctx.Provider value={theme}>
      <ConfigProvider
        theme={{
          algorithm: dark ? antd.darkAlgorithm : antd.defaultAlgorithm,
          token: {
            // Approved new-UI design system: slate surfaces with Aerie's teal
            // accent (#14b8a6). This is an accepted divergence from the static
            // blue (#4d6ef5/#257de0); see docs/UI.md and docs/FEATURES.md.
            colorPrimary: "#14b8a6",
            colorInfo: "#38bdf8",
            colorSuccess: "#22c55e",
            colorWarning: "#f59e0b",
            colorError: "#ef4444",
            colorBgLayout: dark ? "#0b1220" : "#f4f6f9",
            colorBgContainer: dark ? "#111a2b" : "#ffffff",
            colorBgElevated: dark ? "#16213a" : "#ffffff",
            colorBorderSecondary: dark ? "#1e293b" : "#e5e9f0",
            borderRadius: 12,
            wireframe: false,
            fontSize: 14,
            fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          },
          components: {
            Layout: { headerHeight: 48, headerPadding: "0 12px" },
            Card: { borderRadiusLG: 12 },
            Table: { borderRadius: 12 },
          },
        }}
      >
        {children}
      </ConfigProvider>
    </Ctx.Provider>
  );
}

export const useTheme = () => useContext(Ctx);

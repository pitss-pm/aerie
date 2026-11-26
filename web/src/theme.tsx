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

// themeTokens returns the Ant Design token overrides for the active theme.
// The approved new-UI design system is slate surfaces with Aerie's teal hue:
// filled interactive controls use the darker teal (#0f766e, 5.47:1 with white)
// so buttons, switches and active controls clear WCAG AA, while #14b8a6 stays
// the decorative teal accent. This is an accepted divergence from the static
// blue (#4d6ef5/#257de0); see docs/UI.md and docs/FEATURES.md. Semantic status
// colours, secondary copy, hints and placeholders also clear 4.5:1 on the
// surfaces they appear on in both themes.
export function themeTokens(dark: boolean) {
  return {
    colorPrimary: "#0f766e",
    colorPrimaryHover: "#115e59",
    colorPrimaryActive: "#134e4a",
    colorInfo: dark ? "#7dd3fc" : "#0369a1",
    colorSuccess: dark ? "#4ade80" : "#15803d",
    colorWarning: dark ? "#fbbf24" : "#b45309",
    colorError: dark ? "#f87171" : "#b91c1c",
    colorTextSecondary: dark ? "#cbd5e1" : "#475569",
    colorTextTertiary: dark ? "#94a3b8" : "#526075",
    colorTextDescription: dark ? "#94a3b8" : "#475569",
    colorTextPlaceholder: dark ? "#94a3b8" : "#5b6b80",
  };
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
            ...themeTokens(dark),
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

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfigProvider, theme as antd } from "antd";

// Theme is light, dark or what the system says, stored under aerie-ui-theme
// as a plain mode or a JSON object ({"theme":"dark","colorScheme":"..."}).
// The sign-in page reads the same key. colorScheme is the accent colour, teal
// unless set; "default" also means teal.
export type Mode = "light" | "dark" | "system";

// The accent shades antd needs. accents.css holds the full set for the pages.
export const ACCENTS = {
  teal: { label: "Teal", c400: "#2dd4bf", c700: "#0f766e", c800: "#115e59", c900: "#134e4a" },
  blue: { label: "Blue", c400: "#60a5fa", c700: "#1d4ed8", c800: "#1e40af", c900: "#1e3a8a" },
  violet: { label: "Violet", c400: "#a78bfa", c700: "#6d28d9", c800: "#5b21b6", c900: "#4c1d95" },
  rose: { label: "Rose", c400: "#fb7185", c700: "#be123c", c800: "#9f1239", c900: "#881337" },
  orange: { label: "Orange", c400: "#fb923c", c700: "#c2410c", c800: "#9a3412", c900: "#7c2d12" },
} as const;
export type Accent = keyof typeof ACCENTS;

type Theme = {
  mode: Mode;
  setMode: (mode: Mode) => void;
  accent: Accent;
  setAccent: (accent: Accent) => void;
  dark: boolean;
};

const Ctx = createContext<Theme>({
  mode: "system",
  setMode: () => {},
  accent: "teal",
  setAccent: () => {},
  dark: false,
});
export const THEME_KEY = "aerie-ui-theme";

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

// parseStoredTheme accepts a plain mode and a JSON theme value.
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

export function parseStoredAccent(raw: string | null | undefined): Accent {
  try {
    const name = (JSON.parse(raw || "") as { colorScheme?: unknown } | null)?.colorScheme;
    if (typeof name === "string" && Object.prototype.hasOwnProperty.call(ACCENTS, name)) return name as Accent;
  } catch {
    // A plain mode or a malformed value carries no accent.
  }
  return "teal";
}

// storedValue keeps the plain mode for the default accent.
function storedValue(mode: Mode, accent: Accent): string {
  return accent === "teal" ? mode : JSON.stringify({ theme: mode, colorScheme: accent });
}

export function storedTheme(): Mode {
  return parseStoredTheme(safeGet(THEME_KEY)) || "system";
}

function systemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

// themeTokens returns the Ant Design token overrides for the active theme.
// The design system is slate surfaces with an accent hue, Aerie's teal by
// default: filled interactive controls use the accent's 700 shade (teal
// #0f766e, 5.47:1 with white) so buttons, switches and active controls clear
// WCAG AA, while the 500 shade stays decorative. Semantic status colours, secondary copy, hints
// and placeholders also clear 4.5:1 on the surfaces they appear on in both
// themes. See docs/UI.md.
export function themeTokens(dark: boolean, accent: Accent = "teal") {
  const { c700, c800, c900 } = ACCENTS[accent];
  return {
    colorPrimary: c700,
    colorPrimaryHover: c800,
    colorPrimaryActive: c900,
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
  const [accent, setAccentState] = useState<Accent>(() => parseStoredAccent(safeGet(THEME_KEY)));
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
  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);

  const theme = useMemo<Theme>(
    () => ({
      mode,
      accent,
      dark,
      setMode: (m) => {
        setModeState(m);
        safeSet(THEME_KEY, storedValue(m, accent));
      },
      setAccent: (a) => {
        setAccentState(a);
        safeSet(THEME_KEY, storedValue(mode, a));
      },
    }),
    [mode, accent, dark],
  );

  return (
    <Ctx.Provider value={theme}>
      <ConfigProvider
        theme={{
          algorithm: dark ? antd.darkAlgorithm : antd.defaultAlgorithm,
          token: {
            ...themeTokens(dark, accent),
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

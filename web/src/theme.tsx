import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfigProvider, theme as antd } from "antd";

// Theme is light, dark or what the system says. The static UI's key is still
// read, so both UIs agree on the theme.
type Mode = "light" | "dark" | "system";
type Theme = { mode: Mode; setMode: (mode: Mode) => void; dark: boolean };

const Ctx = createContext<Theme>({ mode: "system", setMode: () => {}, dark: false });
const key = "aerie-ui-theme";
const stored = () => localStorage.getItem(key) || localStorage.getItem("aerie-ui-theme");
const systemDark = () => matchMedia("(prefers-color-scheme: dark)").matches;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(() => (stored() === "dark" || stored() === "light" ? (stored() as Mode) : "system"));
  const [system, setSystem] = useState(systemDark);

  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystem(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);

  const dark = mode === "dark" || (mode === "system" && system);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  }, [dark]);

  const theme = useMemo<Theme>(
    () => ({
      mode,
      dark,
      setMode: (m) => {
        setMode(m);
        localStorage.setItem(key, m);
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
            // Slate surfaces like the static UI, with Aerie's teal accent.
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
            Layout: { headerHeight: 56, headerPadding: "0 16px" },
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

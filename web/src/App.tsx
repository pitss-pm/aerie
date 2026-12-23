import { useEffect, useRef, useState, type MouseEvent, type ReactNode, lazy, Suspense } from "react";
import { Button, Drawer, Dropdown, Layout, Tooltip } from "antd";
import type { MenuProps } from "antd";
import {
  CheckOutlined,
  ClusterOutlined,
  DashboardOutlined,
  HistoryOutlined,
  IdcardOutlined,
  LogoutOutlined,
  ApartmentOutlined,
  MenuOutlined,
  MoonOutlined,
  PlayCircleOutlined,
  RadarChartOutlined,
  SettingOutlined,
  SunOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ACCENTS, useTheme, type Accent, type Mode } from "./theme";
import StatusBar from "./components/StatusBar";
import NotFound from "./components/NotFound";
import ErrorBoundary from "./components/ErrorBoundary";
import Live from "./pages/Live";
import Events from "./pages/Events";
import Playback from "./pages/Playback";
import Review from "./pages/Review";
import Settings from "./pages/Settings";
import Detection from "./pages/detection/Detection";
const Workflows = lazy(() => import("./pages/workflows/Workflows"));
import Faces from "./pages/faces/Faces";
import System from "./pages/System";
import Mesh from "./pages/mesh/Mesh";

const NAV = [
  { key: "/", label: "Live", icon: <VideoCameraOutlined /> },
  { key: "/events", label: "Events", icon: <ThunderboltOutlined /> },
  { key: "/playback", label: "Playback", icon: <PlayCircleOutlined /> },
  { key: "/review", label: "Review", icon: <HistoryOutlined /> },
  { key: "/detection", label: "Detection", icon: <RadarChartOutlined /> },
  { key: "/faces", label: "Faces", icon: <IdcardOutlined /> },
  { key: "/workflows", label: "Workflows", icon: <ApartmentOutlined /> },
  { key: "/system", label: "System", icon: <DashboardOutlined /> },
  { key: "/mesh", label: "Mesh", icon: <ClusterOutlined /> },
  { key: "/settings", label: "Settings", icon: <SettingOutlined /> },
];

// navActive marks the current route's nav item; a nested path such as
// /faces/<id> keeps its section active.
function navActive(where: string, key: string): boolean {
  if (where === key) return true;
  if (key === "/") return false;
  return where.startsWith(`${key}/`);
}

const THEME_LABELS: Record<Mode, string> = { light: "Light", dark: "Dark", system: "System" };

// useNarrow is computed synchronously so the first paint already has the right
// frame (no rail/drawer jump on a phone or a desktop).
function useNarrow() {
  const query = "(max-width: 991px)";
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  const [narrow, setNarrow] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(query);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener?.("change", on);
    window.addEventListener("resize", on);
    return () => {
      m.removeEventListener?.("change", on);
      window.removeEventListener("resize", on);
    };
  }, []);
  return narrow;
}

// The shell: a fixed 52px icon rail on computers, a drawer on phones, an
// opaque header, the page scrolling inside its own pane, and the fixed 32px
// status bar along the bottom.
export default function App() {
  const location = useLocation();
  const where = location.pathname;
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const { dark, mode, setMode, accent, setAccent } = useTheme();
  // A UI served from nvr.ui_dir shows Settings in a frame (menu.js), which has
  // its own navigation and status bar around it.
  const [embedded] = useState(() => window.self !== window.top);
  const contentRef = useRef<HTMLElement | null>(null);

  // Every route starts at the top of its own scroll pane.
  useEffect(() => {
    const el = contentRef.current;
    if (el) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
  }, [where]);

  const skipToContent = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    document.getElementById("main")?.focus();
  };

  const themeOption = (selected: boolean, content: ReactNode) => (
    <span className={`theme-option${selected ? " selected" : ""}`}>
      <CheckOutlined aria-hidden="true" />
      {content}
    </span>
  );
  const themeItems: MenuProps["items"] = [
    ...(Object.keys(THEME_LABELS) as Mode[]).map((key) => ({
      key,
      label: themeOption(mode === key, THEME_LABELS[key]),
    })),
    { type: "divider" },
    {
      type: "group",
      label: "Accent",
      children: (Object.keys(ACCENTS) as Accent[]).map((key) => ({
        key: `accent:${key}`,
        label: themeOption(
          accent === key,
          <>
            <span className="theme-swatch" style={{ background: ACCENTS[key].c700 }} aria-hidden="true" />
            {ACCENTS[key].label}
          </>,
        ),
      })),
    },
  ];

  const themeMenu = (
    <Dropdown
      trigger={["click"]}
      open={themeOpen}
      onOpenChange={setThemeOpen}
      menu={{
        items: themeItems,
        selectable: true,
        selectedKeys: [mode, `accent:${accent}`],
        onClick: ({ key }) => {
          if (key.startsWith("accent:")) setAccent(key.slice("accent:".length) as Accent);
          else setMode(key as Mode);
          setThemeOpen(false);
        },
      }}
    >
      <Button
        type="text"
        shape="circle"
        className="shell-icon-btn"
        icon={dark ? <SunOutlined /> : <MoonOutlined />}
        aria-label={`Theme: ${mode}. Change theme`}
        aria-haspopup="menu"
        aria-expanded={themeOpen}
      />
    </Dropdown>
  );

  const signOut = (
    <Tooltip title="Sign out">
      <a className="shell-icon-btn" href="/api/logout" aria-label="Sign out" title="Sign out">
        <LogoutOutlined aria-hidden="true" />
      </a>
    </Tooltip>
  );

  const brand = (
    <Link to="/" className="brand" aria-label="Aerie" onClick={() => setOpen(false)}>
      <img src="/aerie/logo.svg" alt="" width={28} height={28} />
      <span>Aerie</span>
    </Link>
  );

  const drawerBrand = (
    <div className="brand brand-drawer">
      <img src="/aerie/logo.svg" alt="" width={28} height={28} />
      <span>Aerie</span>
    </div>
  );

  const rail = (
    <aside className="app-rail">
      <Link to="/" className="rail-brand" aria-label="Aerie" title="Aerie">
        <img src="/aerie/logo.svg" alt="" width={32} height={32} />
      </Link>
      <nav aria-label="Main navigation" id="app-nav-rail" className="rail-nav">
        {NAV.map((item) => {
          const active = navActive(where, item.key);
          return (
            <Tooltip key={item.key} title={item.label} placement="right">
              <Link
                to={item.key}
                className={`rail-link${active ? " ant-menu-item-selected" : ""}`}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {item.icon}
                <span className="nav-sr-label">{item.label}</span>
              </Link>
            </Tooltip>
          );
        })}
      </nav>
    </aside>
  );

  return (
    <Layout hasSider className="app-shell">
      {!embedded && (
        <a className="skip-link" href="#main" onClick={skipToContent}>
          Skip to content
        </a>
      )}
      {!embedded && !narrow && rail}
      <div className={`app-main${embedded ? " is-embedded" : ""}`}>
        {!embedded && (
          <Layout.Header className="header">
            {narrow && (
              <Button
                type="text"
                icon={<MenuOutlined />}
                onClick={() => setOpen(true)}
                aria-label="Menu"
                aria-expanded={open}
                aria-controls="app-nav-drawer"
              />
            )}
            {narrow && brand}
            <span style={{ flex: 1 }} />
            {themeMenu}
            {signOut}
          </Layout.Header>
        )}
        <Layout.Content className="content app-content" id="main" tabIndex={-1} ref={contentRef}>
          <ErrorBoundary key={where}>
            <div key={where} className="page">
              <Routes>
                <Route path="/" element={<Live />} />
                <Route path="/events" element={<Events />} />
                <Route path="/playback" element={<Playback />} />
                <Route path="/review" element={<Review />} />
                <Route path="/detection" element={<Detection />} />
                <Route path="/workflows" element={<Suspense fallback={null}><Workflows /></Suspense>} />
                <Route path="/faces" element={<Faces />} />
                <Route path="/faces/:personId" element={<Faces />} />
                <Route path="/settings" element={<Settings />} />
                {/* Old bookmark forms: the Settings sections used to be plain
                    fragments (#memory, #features…). Land on the canonical deep
                    link in the Settings page. */}
                <Route path="/cameras" element={<Navigate to="/settings?tab=cameras" replace />} />
                <Route path="/storage" element={<Navigate to="/settings?tab=storage" replace />} />
                <Route path="/memory" element={<Navigate to="/settings?tab=memory" replace />} />
                <Route path="/features" element={<Navigate to="/settings?tab=features" replace />} />
                <Route path="/system" element={<System />} />
                <Route path="/mesh" element={<Mesh />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </div>
          </ErrorBoundary>
        </Layout.Content>
      </div>
      {!embedded && <StatusBar />}
      <Drawer
        placement="left"
        open={open}
        onClose={() => setOpen(false)}
        width={240}
        title={drawerBrand}
        styles={{ body: { padding: 0 } }}
      >
        <nav aria-label="Main navigation" id="app-nav-drawer" className="drawer-nav">
          {NAV.map((item) => {
            const active = navActive(where, item.key);
            return (
              <Link
                key={item.key}
                to={item.key}
                className={`drawer-link${active ? " ant-menu-item-selected" : ""}`}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </Drawer>
    </Layout>
  );
}

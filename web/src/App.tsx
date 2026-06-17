import { useState } from "react";
import { Button, Drawer, Grid, Layout, Menu, Tooltip } from "antd";
import {
  ClusterOutlined,
  DashboardOutlined,
  HistoryOutlined,
  MenuOutlined,
  MoonOutlined,
  PlayCircleOutlined,
  SettingOutlined,
  SunOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { useTheme } from "./theme";
import Live from "./pages/Live";
import Events from "./pages/Events";
import Playback from "./pages/Playback";
import Review from "./pages/Review";
import Settings from "./pages/Settings";
import System from "./pages/System";
import Mesh from "./pages/mesh/Mesh";

// The same shape as the static UI: a side bar on computers, a drawer on
// phones, and the page in the rest.
export default function App() {
  const where = useLocation().pathname;
  const narrow = !Grid.useBreakpoint().lg;
  const [open, setOpen] = useState(false);
  const { dark, mode, setMode } = useTheme();

  const items = [
    { key: "/", icon: <VideoCameraOutlined />, label: <Link to="/">Live</Link> },
    { key: "/events", icon: <ThunderboltOutlined />, label: <Link to="/events">Events</Link> },
    { key: "/playback", icon: <PlayCircleOutlined />, label: <Link to="/playback">Playback</Link> },
    { key: "/review", icon: <HistoryOutlined />, label: <Link to="/review">Review</Link> },
    { key: "/system", icon: <DashboardOutlined />, label: <Link to="/system">System</Link> },
    { type: "divider" as const },
    { key: "/mesh", icon: <ClusterOutlined />, label: <Link to="/mesh">Mesh</Link> },
    { key: "/settings", icon: <SettingOutlined />, label: <Link to="/settings">Settings</Link> },
  ];

  const menu = (
    <Menu
      theme={dark ? "dark" : "light"}
      mode="inline"
      selectedKeys={[where]}
      items={items}
      onClick={() => setOpen(false)}
      style={{ borderInlineEnd: 0 }}
    />
  );
  const brand = (
    <Link to="/" className="brand" aria-label="Aerie" onClick={() => setOpen(false)}>
      <img src="/aerie/logo.svg" alt="" width={28} height={28} />
      <span>Aerie</span>
    </Link>
  );
  const themeButton = (
    <Tooltip title={`Theme: ${mode}`}>
      <Button
        type="text"
        shape="circle"
        onClick={() => setMode(mode === "dark" ? "light" : mode === "light" ? "system" : "dark")}
        icon={dark ? <SunOutlined /> : <MoonOutlined />}
        aria-label="Change theme"
      />
    </Tooltip>
  );

  return (
    <Layout style={{ minHeight: "100vh" }}>
      {!narrow && (
        <Layout.Sider className="sider" width={224} theme={dark ? "dark" : "light"}>
          <div className="sider-brand">{brand}</div>
          {menu}
        </Layout.Sider>
      )}
      <Layout>
        <Layout.Header className="header">
          {narrow && (
            <Button type="text" icon={<MenuOutlined />} onClick={() => setOpen(true)} aria-label="Menu" />
          )}
          {narrow && brand}
          <span style={{ flex: 1 }} />
          {themeButton}
        </Layout.Header>
        <Layout.Content className="content">
          <div key={where} className="page">
            <Routes>
              <Route path="/" element={<Live />} />
              <Route path="/events" element={<Events />} />
              <Route path="/playback" element={<Playback />} />
              <Route path="/review" element={<Review />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/system" element={<System />} />
              <Route path="/mesh" element={<Mesh />} />
              <Route path="*" element={<p>Nothing here.</p>} />
            </Routes>
          </div>
        </Layout.Content>
      </Layout>
      <Drawer placement="left" open={open} onClose={() => setOpen(false)} width={240} title={brand} styles={{ body: { padding: 0 } }}>
        {menu}
      </Drawer>
    </Layout>
  );
}

import { useState } from "react";
import { Button, Drawer, Grid, Layout, Menu, Tooltip } from "antd";
import { MenuOutlined, MoonOutlined, SunOutlined } from "@ant-design/icons";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { useTheme } from "./theme";
import Live from "./pages/Live";
import Events from "./pages/Events";
import Playback from "./pages/Playback";
import Review from "./pages/Review";
import System from "./pages/System";

export default function App() {
  const where = useLocation().pathname;
  const narrow = !Grid.useBreakpoint().md;
  const [open, setOpen] = useState(false);
  const { dark, mode, setMode } = useTheme();
  const items = [
    { key: "/", label: <Link to="/">Live</Link> },
    { key: "/events", label: <Link to="/events">Events</Link> },
    { key: "/playback", label: <Link to="/playback">Playback</Link> },
    { key: "/review", label: <Link to="/review">Review</Link> },
    { key: "/system", label: <Link to="/system">System</Link> },
    { key: "/mesh", label: <a href="/aerie/mesh">Mesh</a> },
    { key: "/settings", label: <a href="/aerie/settings">Settings</a> },
  ];
  const menu = (
    <Menu
      theme={narrow ? (dark ? "dark" : "light") : "dark"}
      mode={narrow ? "inline" : "horizontal"}
      selectedKeys={[where]}
      items={items}
      onClick={() => setOpen(false)}
    />
  );
  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Layout.Header className="header">
        {narrow && <Button type="text" icon={<MenuOutlined />} onClick={() => setOpen(true)} style={{ color: "#fff" }} aria-label="Menu" />}
        <Link to="/" className="brand" aria-label="Aerie">
          <img src="/aerie/logo.svg" alt="" width={30} height={30} />
          {!narrow && <span>Aerie</span>}
        </Link>
        {!narrow && menu}
        <Tooltip title={`Theme: ${mode}`}>
          <Button
            type="text"
            shape="circle"
            onClick={() => setMode(mode === "dark" ? "light" : mode === "light" ? "system" : "dark")}
            icon={dark ? <SunOutlined /> : <MoonOutlined />}
            style={{ color: "#fff" }}
            aria-label="Change theme"
          />
        </Tooltip>
      </Layout.Header>
      <Drawer placement="left" open={open} onClose={() => setOpen(false)} width={260} title="Aerie" styles={{ body: { padding: 0 } }}>
        {menu}
      </Drawer>
      <Layout.Content className="content">
        <div key={where} className="page">
          <Routes>
            <Route path="/" element={<Live />} />
            <Route path="/events" element={<Events />} />
            <Route path="/playback" element={<Playback />} />
            <Route path="/review" element={<Review />} />
            <Route path="/system" element={<System />} />
            <Route path="*" element={<p>Nothing here.</p>} />
          </Routes>
        </div>
      </Layout.Content>
      <Layout.Footer style={{ textAlign: "center", opacity: 0.6 }}>Aerie · in-memory NVR</Layout.Footer>
    </Layout>
  );
}

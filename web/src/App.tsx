import { Layout, Menu } from "antd";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import Live from "./pages/Live";
import Events from "./pages/Events";
import Playback from "./pages/Playback";
import Review from "./pages/Review";
import System from "./pages/System";

export default function App() {
  const where = useLocation().pathname;
  const items = [
    { key: "/", label: <Link to="/">Live</Link> },
    { key: "/events", label: <Link to="/events">Events</Link> },
    { key: "/playback", label: <Link to="/playback">Playback</Link> },
    { key: "/review", label: <Link to="/review">Review</Link> },
    { key: "/system", label: <Link to="/system">System</Link> },
    { key: "/mesh", label: <a href="/aerie/mesh">Mesh</a> },
    { key: "/settings", label: <a href="/aerie/settings">Settings</a> },
  ];
  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Layout.Header style={{ display: "flex", alignItems: "center", gap: 16, paddingInline: 16 }}>
        <img src="/aerie/logo.svg" alt="Aerie" width={30} height={30} style={{ borderRadius: 7 }} />
        <Menu theme="dark" mode="horizontal" selectedKeys={[where]} items={items} style={{ flex: 1, minWidth: 0 }} />
      </Layout.Header>
      <Layout.Content style={{ padding: 16 }}>
        <Routes>
          <Route path="/" element={<Live />} />
          <Route path="/events" element={<Events />} />
          <Route path="/playback" element={<Playback />} />
          <Route path="/review" element={<Review />} />
          <Route path="/system" element={<System />} />
          <Route path="*" element={<p>Nothing here.</p>} />
        </Routes>
      </Layout.Content>
    </Layout>
  );
}

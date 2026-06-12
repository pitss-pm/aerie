// The Settings page: cameras discovery, storage and retention, memory,
// recording and optional features, all talking to the node's JSON API.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Card, Skeleton, Tabs, Typography } from "antd";
import {
  CloudServerOutlined,
  DatabaseOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import CamerasTab from "./settings/CamerasTab";
import StorageTab from "./settings/StorageTab";
import MemoryTab from "./settings/MemoryTab";
import FeaturesTab from "./settings/FeaturesTab";
import { useSettings } from "./settings/useSettings";
import type { SettingsData } from "./settings/types";
import "./settings/settings.css";

const tabLabel = (icon: ReactNode, text: string) => (
  <span className="settings-tab-label">
    {icon}
    {text}
  </span>
);

export default function Settings() {
  const { data: settings, error, loading, reload } = useSettings();
  const [tab, setTab] = useState("storage");
  const rateRetried = useRef(false);

  // Camera rates are measured a few seconds after start; fetch them once if
  // the first settings load came back before any rate was known.
  useEffect(() => {
    if (!settings || settings.system.rate > 0 || rateRetried.current) return;
    rateRetried.current = true;
    const timer = window.setTimeout(() => void reload(), 4000);
    return () => clearTimeout(timer);
  }, [settings, reload]);

  const withSettings = (render: (s: SettingsData) => ReactNode) => {
    if (settings) return render(settings);
    return (
      <Card className="settings-section-card">
        {loading ? (
          <Skeleton active paragraph={{ rows: 5 }} />
        ) : (
          <Typography.Text type="secondary">Settings are not available right now.</Typography.Text>
        )}
      </Card>
    );
  };

  return (
    <div className="settings-page">
      <Card className="settings-section-card">
        <div className="settings-hero" style={{ marginBottom: 0 }}>
          <div className="settings-hero-icon">
            <SettingOutlined />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <Typography.Title level={3}>Settings</Typography.Title>
            <p className="settings-subtitle">Cameras, storage, retention, memory and recording for this node.</p>
          </div>
        </div>
      </Card>

      <Alert
        type="info"
        showIcon
        title="Changing settings needs api.token"
        description="This page can be read without a token. Saving, testing storage or changing discovery needs api.token on the server; without it, changes are refused with a message."
        style={{ marginBottom: 16 }}
      />

      {settings && !settings.persistent && (
        <Alert
          type="warning"
          showIcon
          title="Changes here last until the next restart. Set node.settings_file to keep them."
          style={{ marginBottom: 16 }}
        />
      )}

      {error && (
        <Alert
          type="error"
          showIcon
          title="Settings could not be read"
          description={error}
          action={
            <Button size="small" onClick={() => void reload()}>
              Try again
            </Button>
          }
          style={{ marginBottom: 16 }}
        />
      )}

      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: "cameras",
            label: tabLabel(<VideoCameraOutlined />, "Cameras"),
            children: <CamerasTab active={tab === "cameras"} />,
          },
          {
            key: "storage",
            label: tabLabel(<CloudServerOutlined />, "Storage"),
            children: withSettings((s) => <StorageTab settings={s} onSettingsChanged={reload} />),
          },
          {
            key: "memory",
            label: tabLabel(<DatabaseOutlined />, "Memory"),
            children: withSettings((s) => <MemoryTab settings={s} onSaved={reload} />),
          },
          {
            key: "features",
            label: tabLabel(<ThunderboltOutlined />, "Features"),
            children: withSettings((s) => <FeaturesTab settings={s} onSaved={reload} />),
          },
        ]}
      />
    </div>
  );
}

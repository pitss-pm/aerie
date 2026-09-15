// The Settings page: cameras discovery, storage, retention, memory, recording
// and optional features, plus the client UI preferences and read-only views
// of the node's configuration. Every view has a URL deep link.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Button, Card, Modal, Select, Skeleton, Typography } from "antd";
import {
  AimOutlined,
  BellOutlined,
  BugOutlined,
  CloudOutlined,
  CloudServerOutlined,
  ControlOutlined,
  DatabaseOutlined,
  ExperimentOutlined,
  SettingOutlined,
  SlidersOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import CamerasTab from "./settings/CamerasTab";
import StorageTab from "./settings/StorageTab";
import MemoryTab from "./settings/MemoryTab";
import FeaturesTab from "./settings/FeaturesTab";
import UiTab from "./settings/UiTab";
import { ReadOnlyPage, isReadOnlyPage } from "./settings/ReadOnlyViews";
import { useConfigDoc } from "./settings/readOnly";
import { SettingsDraftsProvider } from "./settings/drafts";
import { UnsavedChangesContext, type UnsavedChangesRegistry } from "./settings/unsaved";
import { useSettings } from "./settings/useSettings";
import {
  isCameraPage,
  isSettingsTab,
  useSettingsTab,
  type SettingsPage,
  type SettingsTab,
  type SettingsView,
} from "./settings/useSettingsTab";
import type { SettingsData } from "./settings/types";
import "./settings/settings.css";

const AERIE_TABS: { key: SettingsTab; label: string; icon: ReactNode }[] = [
  { key: "cameras", label: "Cameras", icon: <VideoCameraOutlined /> },
  { key: "storage", label: "Storage", icon: <CloudServerOutlined /> },
  { key: "memory", label: "Memory", icon: <DatabaseOutlined /> },
  { key: "features", label: "Features", icon: <ThunderboltOutlined /> },
];

const MORE_VIEWS: { key: SettingsPage; label: string; icon: ReactNode }[] = [
  { key: "ui", label: "UI", icon: <ControlOutlined /> },
  { key: "enrichments", label: "Enrichments", icon: <ExperimentOutlined /> },
  { key: "camera-settings", label: "Camera settings", icon: <SlidersOutlined /> },
  { key: "masks-zones", label: "Masks & zones", icon: <AimOutlined /> },
  { key: "motion-tuner", label: "Motion tuner", icon: <ThunderboltOutlined /> },
  { key: "debug", label: "Debug", icon: <BugOutlined /> },
  { key: "users", label: "Users", icon: <TeamOutlined /> },
  { key: "notifications", label: "Notifications", icon: <BellOutlined /> },
  { key: "plus", label: "Plus", icon: <CloudOutlined /> },
];

function viewLabel(view: SettingsView): string {
  const all = [...AERIE_TABS, ...MORE_VIEWS];
  return all.find((item) => item.key === view)?.label ?? view;
}

export default function Settings() {
  const { data: settings, error, loading, reload, refreshSystem } = useSettings();
  const { view, camera, setView, setCamera } = useSettingsTab();
  const needsRate = !!settings && settings.system.rate <= 0;

  // Camera rates are measured a few seconds after start. While none is known
  // yet, take only the system figures every four seconds so unsaved drafts
  // stay intact, re-arming as long as the rate is still zero.
  useEffect(() => {
    if (!needsRate) return;
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      const next = await refreshSystem();
      if (cancelled) return;
      if (next && next.rate > 0) return;
      timer = window.setTimeout(() => void tick(), 4000);
    };
    timer = window.setTimeout(() => void tick(), 4000);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [needsRate, refreshSystem]);

  // Unsaved changes: forms register themselves, and switching views asks
  // before discarding them.
  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(() => new Set());
  const [draftEpoch, setDraftEpoch] = useState(0);
  const setDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyKeys((prev) => {
      if (prev.has(key) === dirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const registry = useMemo<UnsavedChangesRegistry>(() => ({ setDirty }), [setDirty]);
  const dirty = dirtyKeys.size > 0;
  const [pendingView, setPendingView] = useState<SettingsView>();

  const navigate = (next: SettingsView) => {
    if (next === view) return;
    if (dirty) setPendingView(next);
    else setView(next);
  };

  const discardAndLeave = () => {
    const next = pendingView;
    setPendingView(undefined);
    if (!next) return;
    setDirtyKeys(new Set());
    setDraftEpoch((n) => n + 1);
    setView(next);
  };

  // Read-only views read GET /api/config only while one of them is active.
  const readOnly = isReadOnlyPage(view);
  const {
    config,
    error: configError,
    loading: configLoading,
    reload: reloadConfig,
  } = useConfigDoc(readOnly);
  const configCameras = useMemo(() => Object.keys(config?.cameras ?? {}).sort(), [config]);
  const scoped = isCameraPage(view);
  const effectiveCamera = scoped
    ? camera && configCameras.includes(camera)
      ? camera
      : configCameras[0]
    : undefined;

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

  const renderView = () => {
    if (isSettingsTab(view)) {
      switch (view) {
        case "cameras":
          return <CamerasTab active />;
        case "storage":
          return <StorageTab settings={settings} loading={loading} onSettingsChanged={reload} />;
        case "memory":
          return withSettings((s) => <MemoryTab settings={s} onSaved={reload} />);
        case "features":
          return withSettings((s) => <FeaturesTab settings={s} onSaved={reload} />);
      }
    }
    if (view === "ui") return <UiTab />;
    return (
      <>
        {scoped && (
          <div className="settings-scope-bar">
            <label htmlFor="settings-camera" className="settings-scope-label">
              Camera
            </label>
            <Select
              id="settings-camera"
              aria-label="Camera"
              className="settings-camera-select"
              value={effectiveCamera}
              placeholder={configLoading ? "Loading cameras…" : configCameras.length ? "Select a camera" : "No cameras"}
              loading={configLoading}
              disabled={!configCameras.length}
              onChange={(name: string) => setCamera(name)}
              options={configCameras.map((name) => ({ value: name, label: name }))}
              style={{ minWidth: 180 }}
            />
            <Typography.Text type="secondary" className="settings-scope-hint">
              Read-only values for this camera
            </Typography.Text>
          </div>
        )}
        <ReadOnlyPage
          page={view}
          config={config}
          configError={configError}
          configLoading={configLoading}
          reloadConfig={() => void reloadConfig()}
          camera={effectiveCamera}
        />
      </>
    );
  };

  const navButton = (key: SettingsView, label: string, icon: ReactNode) => (
    <button
      key={key}
      id={`settings-tab-${key}`}
      type="button"
      role="tab"
      aria-label={label}
      aria-selected={view === key}
      aria-controls={`settings-panel-${key}`}
      className={"settings-nav-tab" + (view === key ? " is-active" : "")}
      onClick={() => navigate(key)}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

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

      <UnsavedChangesContext.Provider value={registry}>
        <SettingsDraftsProvider key={draftEpoch} settings={settings}>
          <div className="settings-nav" role="tablist" aria-label="Settings sections">
            {AERIE_TABS.map((item) => navButton(item.key, item.label, item.icon))}
            <span className="settings-nav-divider" role="presentation" />
            {MORE_VIEWS.map((item) => navButton(item.key, item.label, item.icon))}
          </div>

          <div
            id={`settings-panel-${view}`}
            role="tabpanel"
            aria-labelledby={`settings-tab-${view}`}
            className="settings-panel"
          >
            {renderView()}
          </div>
        </SettingsDraftsProvider>
      </UnsavedChangesContext.Provider>

      <Modal
        open={!!pendingView}
        title="You have unsaved changes."
        onCancel={() => setPendingView(undefined)}
        footer={[
          <Button key="cancel" htmlType="button" onClick={() => setPendingView(undefined)}>
            Cancel
          </Button>,
          <Button key="discard" htmlType="button" danger type="primary" onClick={discardAndLeave}>
            Discard changes
          </Button>,
        ]}
      >
        <p style={{ marginTop: 0 }}>
          Leaving for <strong>{pendingView ? viewLabel(pendingView) : ""}</strong> discards the changes you have not saved.
        </p>
      </Modal>
    </div>
  );
}

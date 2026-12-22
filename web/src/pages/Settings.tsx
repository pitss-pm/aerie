// The Settings page: cameras discovery, storage, retention, memory, recording
// and optional features, plus the client UI preferences and read-only views
// of the node's configuration. Every view has a URL deep link.

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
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
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import CamerasTab from "./settings/CamerasTab";
import StorageTab from "./settings/StorageTab";
import MemoryTab from "./settings/MemoryTab";
import FeaturesTab from "./settings/FeaturesTab";
import UiTab from "./settings/UiTab";
import { ReadOnlyPage, isReadOnlyPage } from "./settings/ReadOnlyViews";
import { useConfigDoc } from "./settings/readOnly";
import { SettingsDraftsProvider } from "./settings/drafts";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { UnsavedChangesContext, type UnsavedChangesRegistry } from "./settings/unsaved";
import { useSettings } from "./settings/useSettings";
import {
  isCameraPage,
  isSettingsPage,
  isSettingsTab,
  tabFromFragment,
  parseSettingsLocation,
  sameSettingsLocation,
  settingsHash,
  useHashSettingsNav,
  type SettingsLocation,
  type SettingsNavAdapter,
  type SettingsPage as SettingsPageView,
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

const MORE_VIEWS: { key: SettingsPageView; label: string; icon: ReactNode }[] = [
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

const ALL_VIEWS: { key: SettingsView; label: string; icon: ReactNode }[] = [...AERIE_TABS, ...MORE_VIEWS];

const tabDomId = (key: SettingsView) => `settings-tab-${key}`;
const panelDomId = (key: SettingsView) => `settings-panel-${key}`;

function viewLabel(view: SettingsView): string {
  return ALL_VIEWS.find((item) => item.key === view)?.label ?? view;
}

// Inside the app the router location is the source of truth; without a router
// (unit tests) the same adapter shape is backed by the URL hash.
function RouterSettingsShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { pathname, search, hash } = location;
  const url = useMemo(() => parseSettingsLocation(pathname, search, hash), [pathname, search, hash]);
  const normalize = hash !== "" && tabFromFragment(hash) !== undefined;
  const replace = useCallback(
    (next: SettingsLocation) => {
      navigate(settingsHash("#/settings", next).slice(1), { replace: true });
    },
    [navigate],
  );
  const nav = useMemo<SettingsNavAdapter>(() => ({ location: url, normalize, replace }), [url, normalize, replace]);
  return <SettingsPage nav={nav} />;
}

function HashSettingsShell() {
  const nav = useHashSettingsNav();
  return <SettingsPage nav={nav} />;
}

export default function Settings() {
  const inRouter = useInRouterContext();
  return inRouter ? <RouterSettingsShell /> : <HashSettingsShell />;
}

function SettingsPage({ nav }: { nav: SettingsNavAdapter }) {
  useDocumentTitle("Settings - Aerie");
  const { data: settings, error, loading, reload, refreshSystem } = useSettings();
  const [shown, setShown] = useState<SettingsLocation>(() => nav.location);
  const [missingCamera, setMissingCamera] = useState<string>();
  const { view, camera } = shown;

  // Camera rates are measured a few seconds after start. While none is known
  // yet, take only the system figures every four seconds so unsaved drafts
  // stay intact, re-arming as long as the rate is still zero.
  const needsRate = !!settings && settings.system.rate <= 0;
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
  const [pending, setPending] = useState<SettingsLocation>();

  const go = useCallback(
    (next: SettingsLocation) => {
      setShown(next);
      nav.replace(next);
    },
    [nav],
  );

  // Trailing section fragments (#/settings#memory) are normalised once the
  // page has mounted so the URL carries the canonical ?tab= deep link. In
  // app navigation into a trailing-fragment URL, normalise to the parsed incoming
  // location (not the stale visible view) unless the unsaved guard is going
  // to reject it.
  useEffect(() => {
    if (!nav.normalize) return;
    if (dirty && !sameSettingsLocation(nav.location, shown)) return;
    nav.replace(nav.location);
  }, [nav, shown, dirty]);

  // In-app navigation (StatusBar, rail, Live, Back/Forward) changes the URL
  // without unmounting Settings. Follow it, but respect unsaved drafts: keep
  // the old view on screen, put the URL back to match it, and ask first.
  useEffect(() => {
    const incoming = nav.location;
    if (sameSettingsLocation(incoming, shown)) return;
    if (incoming.view === shown.view) {
      setShown(incoming);
      return;
    }
    if (dirty) {
      setPending(incoming);
      nav.replace(shown);
      return;
    }
    setShown(incoming);
  }, [nav, shown, dirty]);

  const navigate = (next: SettingsView) => {
    if (next === shown.view) return;
    const keepCamera = isCameraPage(next) && shown.camera ? shown.camera : undefined;
    const target: SettingsLocation = keepCamera ? { view: next, camera: keepCamera } : { view: next };
    if (dirty) {
      setPending(target);
      return;
    }
    go(target);
  };

  const applyCamera = useCallback(
    (name?: string) => {
      if (!isSettingsPage(shown.view)) return;
      go(name ? { view: shown.view, camera: name } : { view: shown.view });
    },
    [go, shown.view],
  );

  const selectCamera = (name: string) => {
    setMissingCamera(undefined);
    applyCamera(name);
  };

  const discardAndLeave = () => {
    const target = pending;
    setPending(undefined);
    if (!target) return;
    setDirtyKeys(new Set());
    setDraftEpoch((n) => n + 1);
    go(target);
  };

  // Read-only views read GET /api/config only while one of them is active.
  const readOnly = isReadOnlyPage(view);
  const {
    config,
    error: configError,
    errorStatus: configErrorStatus,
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

  // A camera-scoped URL must name the camera on screen. Once the config has
  // loaded, an absent or unknown ?camera= is replaced with the effective one
  // (and an unknown name is explained) instead of showing another camera
  // under the wrong URL.
  useEffect(() => {
    setMissingCamera(undefined);
  }, [view]);

  useEffect(() => {
    if (!scoped || !config || !effectiveCamera) return;
    if (shown.camera === effectiveCamera) return;
    if (shown.camera && !configCameras.includes(shown.camera)) setMissingCamera(shown.camera);
    applyCamera(effectiveCamera);
  }, [scoped, config, effectiveCamera, configCameras, shown.camera, applyCamera]);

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
          return <CamerasTab active onChanged={() => void reload()} />;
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
              onChange={selectCamera}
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
          configErrorStatus={configErrorStatus}
          configLoading={configLoading}
          reloadConfig={() => void reloadConfig()}
          camera={effectiveCamera}
        />
      </>
    );
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, key: SettingsView) => {
    const index = ALL_VIEWS.findIndex((item) => item.key === key);
    if (index < 0) return;
    let nextIndex: number;
    switch (e.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % ALL_VIEWS.length;
        break;
      case "ArrowLeft":
        nextIndex = (index - 1 + ALL_VIEWS.length) % ALL_VIEWS.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = ALL_VIEWS.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    const next = ALL_VIEWS[nextIndex].key;
    navigate(next);
    if (!dirty) document.getElementById(tabDomId(next))?.focus();
  };

  const navButton = (key: SettingsView, label: string, icon: ReactNode) => {
    const active = view === key;
    return (
      <button
        key={key}
        id={tabDomId(key)}
        type="button"
        role="tab"
        aria-label={label}
        aria-selected={active}
        aria-controls={active ? panelDomId(key) : undefined}
        tabIndex={active ? 0 : -1}
        className={"settings-nav-tab" + (active ? " is-active" : "")}
        onClick={() => navigate(key)}
        onKeyDown={(e) => onTabKeyDown(e, key)}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  };

  const pendingView = pending?.view;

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

      {missingCamera && (
        <Alert
          type="info"
          showIcon
          title={`Camera ${missingCamera} was not found`}
          description={effectiveCamera ? `Showing ${effectiveCamera} instead.` : "No cameras are configured."}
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
            id={panelDomId(view)}
            role="tabpanel"
            aria-labelledby={tabDomId(view)}
            className="settings-panel"
          >
            {renderView()}
          </div>
        </SettingsDraftsProvider>
      </UnsavedChangesContext.Provider>

      <Modal
        open={!!pending}
        title="You have unsaved changes."
        onCancel={() => setPending(undefined)}
        footer={[
          <Button key="cancel" htmlType="button" onClick={() => setPending(undefined)}>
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

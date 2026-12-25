// Features tab: the shared summary plus a read-only pointer to the dedicated
// Detection page, where the master, type, stage and per-camera detection
// switches live. No detection switches are saved from Settings any more.

import { Card } from "antd";
import { ArrowRightOutlined, RadarChartOutlined } from "@ant-design/icons";
import { Link, useInRouterContext } from "react-router-dom";
import { useFilesDraft, useRecDraft } from "./drafts";
import GpuCard from "./GpuCard";
import TogetherSummary from "./TogetherSummary";
import type { SettingsData } from "./types";
import "../detection/detection.css";

// detectionSummary derives the read-only figures from saved settings only.
// The built-in motion type counts as enabled unless types.motion is false;
// other types count when their saved override is true, since missing labels
// are on by default and the Settings tab does not read the label list.
export function detectionSummary(settings: SettingsData) {
  const extras = settings.extras ?? { motion: true, detection: true, events: true };
  const types = extras.types ?? {};
  const cameras = extras.cameras ?? {};
  const motionTypeOn = types.motion !== false;
  const extraEnabled = Object.entries(types).filter(([key, on]) => key !== "motion" && on === true).length;
  const enabledTypes = (motionTypeOn ? 1 : 0) + extraEnabled;
  const cameraKeys = Object.keys(cameras);
  const cameraNames = cameraKeys.length ? cameraKeys : (settings.cameras ?? []).map((c) => c.name).filter(Boolean);
  const camerasOff = cameraKeys.filter((name) => cameras[name] === false).length;
  return {
    enabled: extras.enabled !== false,
    motion: extras.motion !== false,
    detection: extras.detection !== false,
    events: extras.events !== false,
    enabledTypes,
    camerasTotal: cameraNames.length,
    camerasOff,
  };
}

function DetectionPageLink() {
  const inRouter = useInRouterContext();
  const content = (
    <>
      <RadarChartOutlined aria-hidden="true" /> Open Detection page <ArrowRightOutlined aria-hidden="true" />
    </>
  );
  // Settings is always rendered inside the app router; the plain anchor keeps
  // unit tests that render the tab on its own working too.
  if (!inRouter) {
    return (
      <a href="#/detection" className="settings-detection-open">
        {content}
      </a>
    );
  }
  return (
    <Link to="/detection" className="settings-detection-open">
      {content}
    </Link>
  );
}

export default function FeaturesTab({
  settings,
}: {
  settings: SettingsData;
  onSaved?: () => Promise<unknown>;
}) {
  const [files] = useFilesDraft(settings);
  const [rec] = useRecDraft(settings);
  const status = detectionSummary(settings);

  const switches = [
    { key: "detection", label: "Detection", on: status.enabled },
    { key: "motion", label: "Motion", on: status.motion },
    { key: "detection-follow", label: "Follow what moves", on: status.detection },
    { key: "events", label: "Keep events", on: status.events },
  ];

  return (
    <>
      <TogetherSummary
        settings={settings}
        segment={rec.segment}
        hot={rec.hot}
        minSize={files.minSize}
        maxWait={files.maxWait}
      />
      <Card className="settings-section-card settings-detection-moved" title="Detection has its own page">
        <p className="settings-section-intro">
          Detection switches moved to a dedicated control center with live activity: the master switch, detection types,
          pipeline stages and per-camera detection.
        </p>
        <div className="settings-detection-status-grid" role="list" aria-label="Detection status summary">
          {switches.map((item) => (
            <div key={item.key} className="settings-detection-status-item" role="listitem">
              <span className="settings-detection-status-label">{item.label}</span>
              <span className={`settings-detection-pill ${item.on ? "is-on" : "is-off"}`}>{item.on ? "On" : "Off"}</span>
            </div>
          ))}
          <div className="settings-detection-status-item" role="listitem">
            <span className="settings-detection-status-label">Detection types</span>
            <span className="settings-detection-status-value">
              {status.enabledTypes} enabled {status.enabledTypes === 1 ? "type" : "types"}
            </span>
          </div>
          <div className="settings-detection-status-item" role="listitem">
            <span className="settings-detection-status-label">Cameras</span>
            <span className="settings-detection-status-value">
              {status.camerasTotal} {status.camerasTotal === 1 ? "camera" : "cameras"}
              {status.camerasOff > 0 ? ` · ${status.camerasOff} off` : ""}
            </span>
          </div>
        </div>
        <div className="settings-detection-actions">
          <DetectionPageLink />
          <span className="settings-detection-hint">Read-only summary. Change switches on the Detection page.</span>
        </div>
      </Card>
      <GpuCard />
    </>
  );
}

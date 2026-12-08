// The Detection page: a dedicated control center for the master detection
// switch, detection types, pipeline stages and per-camera detection, next to
// live activity from the events API. Edits are a draft until Save changes;
// the Detection controls live in one PUT /api/aerie/settings/extras body.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, InputNumber, Skeleton, Slider, Switch } from "antd";
import {
  AimOutlined,
  CheckCircleOutlined,
  NodeIndexOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  SaveOutlined,
  ScanOutlined,
  SlidersOutlined,
  TagsOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { api } from "../../api";
import ActivityDashboard, { EventThumb } from "./ActivityPanels";
import {
  SENSITIVITY_LIMITS,
  SENSITIVITY_PRESETS,
  cameraNamesFrom,
  cameraTitle,
  clampSensitivityValue,
  countEnabled,
  draftFrom,
  latestByCamera,
  payloadFrom,
  sameBoolMap,
  sameDraft,
  sameMotionSensitivity,
  sensitivityPresetKey,
  sensitivityPresetLabel,
  sensitivityPresetValues,
  typeHelp,
  typeKeysFrom,
  typeTitle,
} from "./model";
import { useDetectionActivity, useDetectionSettings, useLabelTypes } from "./useDetection";
import type { DetectionSettings, Draft, Feedback, SensitivityDraft } from "./types";
import "./detection.css";

type ActivityQuery = ReturnType<typeof useDetectionActivity>;

type SensitivityControl = {
  key: keyof SensitivityDraft;
  id: string;
  label: string;
  help: string;
  range: string;
  format: (v: number) => string;
  minLabel: string;
  maxLabel: string;
};

const SENSITIVITY_CONTROLS: SensitivityControl[] = [
  {
    key: "motion_threshold",
    id: "sensitivity-motion-threshold",
    label: "Motion threshold",
    help: "Pixel brightness change needed to count as motion. Lower = more sensitive.",
    range: "1–255",
    format: (v) => `${v}`,
    minLabel: "1 · more sensitive",
    maxLabel: "255 · less sensitive",
  },
  {
    key: "motion_contour_area",
    id: "sensitivity-motion-area",
    label: "Minimum motion area",
    help: "Smallest changed patch at the analysis height. Higher ignores small flickers and sensor noise.",
    range: "1–1000",
    format: (v) => `${v}`,
    minLabel: "1",
    maxLabel: "1000",
  },
  {
    key: "detection_min_size_pct",
    id: "sensitivity-min-size",
    label: "Minimum detection size",
    help: "Smallest detected box as a share of the picture. Higher filters small moving noise before tracking/events.",
    range: "0.01–20%",
    format: (v) => `${v}%`,
    minLabel: "0.01%",
    maxLabel: "20%",
  },
  {
    key: "detection_min_area",
    id: "sensitivity-min-area",
    label: "Minimum detection area",
    help: "Smallest box in analysed pixels (0 uses the size share only).",
    range: "0–100,000 px",
    format: (v) => `${v} px`,
    minLabel: "0 px",
    maxLabel: "100000 px",
  },
];

function useDocumentTitle() {
  // Restores the shell title on unmount; StrictMode remounts end on the
  // Detection title because the effect runs again after its cleanup.
  useEffect(() => {
    const previous = document.title;
    document.title = "Detection - Aerie";
    return () => {
      document.title = previous;
    };
  }, []);
}

function LoadingPage({ loading, error, reloading, reload }: { loading: boolean; error?: string; reloading: boolean; reload: () => void }) {
  return (
    <div className="detection-page" aria-busy={loading}>
      <header className="detection-hero detection-hero-loading">
        <div className="detection-hero-art" aria-hidden="true">
          <span className="detection-hero-grid" />
          <span className="detection-ring detection-ring-1" />
          <span className="detection-ring detection-ring-2" />
          <span className="detection-ring detection-ring-3" />
        </div>
        <div className="detection-hero-copy">
          <span className="detection-kicker">
            <RadarChartOutlined aria-hidden="true" /> Detection control center
          </span>
          <h1 className="detection-title">Detection</h1>
          <p className="detection-lede">
            Control motion analysis, detection types and per-camera detection. Recordings and uploads always carry on.
          </p>
        </div>
      </header>
      {loading ? (
        <>
          <p role="status" aria-live="polite" className="detection-loading-label">
            Loading detection settings…
          </p>
          <div className="detection-panel" aria-hidden="true">
            <Skeleton active paragraph={{ rows: 9 }} />
          </div>
        </>
      ) : (
        <Alert
          className="detection-load-error"
          type="error"
          showIcon
          title="Detection settings could not be read"
          description={error ?? "The settings API did not answer."}
          action={
            <Button size="small" onClick={reload} loading={reloading}>
              Try again
            </Button>
          }
        />
      )}
    </div>
  );
}

export default function Detection() {
  useDocumentTitle();
  const settingsQuery = useDetectionSettings();
  const labels = useLabelTypes();
  const activityQuery = useDetectionActivity();
  const { data, error, loading, reloading, reload } = settingsQuery;

  if (!data) {
    return <LoadingPage loading={loading} error={error} reloading={reloading} reload={() => void reload()} />;
  }
  return <DetectionForm settings={data} labels={labels} activityQuery={activityQuery} reloadSettings={reload} settingsError={error} settingsReloading={reloading} />;
}

function DetectionForm({
  settings,
  labels,
  activityQuery,
  reloadSettings,
  settingsError,
  settingsReloading,
}: {
  settings: DetectionSettings;
  labels: string[];
  activityQuery: ActivityQuery;
  reloadSettings: () => Promise<DetectionSettings | undefined>;
  settingsError?: string;
  settingsReloading: boolean;
}) {
  const typeKeys = useMemo(() => typeKeysFrom(labels, settings.extras), [labels, settings.extras]);
  const cameraNames = useMemo(() => cameraNamesFrom(settings), [settings]);
  const saved = useMemo(() => draftFrom(settings.extras, typeKeys, cameraNames), [settings.extras, typeKeys, cameraNames]);
  const savedKey = JSON.stringify(saved);

  const [draft, setDraft] = useState<Draft>(() => saved);
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);

  // A fresh settings read (after Save or from a reload) becomes the draft.
  useEffect(() => {
    setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- savedKey tracks saved's content.
  }, [savedKey]);

  const dirty = !sameDraft(draft, saved);
  const masterOff = !draft.enabled;
  const locked = masterOff || saving;

  const { activity, error: activityError, loading: activityLoading, reloading: activityReloading, reload: reloadActivity } = activityQuery;

  const latest = useMemo(() => (activity ? latestByCamera(activity.events) : {}), [activity]);
  const enabledTypes = countEnabled(draft.types, typeKeys);
  const enabledCameras = countEnabled(draft.cameras, cameraNames);

  const update = useCallback((patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setFeedback(undefined);
  }, []);

  const setType = (key: string, on: boolean) => {
    setDraft((d) => ({ ...d, types: { ...d.types, [key]: on } }));
    setFeedback(undefined);
  };
  const setCamera = (name: string, on: boolean) => {
    setDraft((d) => ({ ...d, cameras: { ...d.cameras, [name]: on } }));
    setFeedback(undefined);
  };

  const setSensitivity = (field: keyof SensitivityDraft, raw: number | null) => {
    if (raw === null || typeof raw !== "number") return;
    const value = clampSensitivityValue(field, raw);
    setDraft((d) => ({ ...d, sensitivity: { ...d.sensitivity, [field]: value } }));
    setFeedback(undefined);
  };

  // Restores the displayed number after a field was left empty.
  const syncSensitivity = (field: keyof SensitivityDraft) => {
    setDraft((d) => ({
      ...d,
      sensitivity: { ...d.sensitivity, [field]: clampSensitivityValue(field, d.sensitivity[field]) },
    }));
  };

  const applyPreset = (key: "high" | "balanced" | "low") => {
    const sensitivity = sensitivityPresetValues(key);
    setDraft((d) => ({ ...d, sensitivity }));
    setFeedback(undefined);
  };

  const sensitivityPreset = sensitivityPresetKey(draft.sensitivity);
  const sensitivityName = sensitivityPresetLabel(draft.sensitivity);

  // Warn before a full page unload drops an unsaved draft.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const save = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (saving || !dirty) return;
    setFeedback({ kind: "info", text: "Saving…" });
    setSaving(true);
    const payload = payloadFrom(draft, typeKeys, cameraNames);
    try {
      await api<{ success?: boolean }>("/api/aerie/settings/extras", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const next = await reloadSettings();
      if (!next) {
        setFeedback({ kind: "warning", text: "Saved, but the new settings could not be read back. Reload the page to see them." });
        return;
      }
      let text = "Saved.";
      if (saved.motion !== draft.motion) {
        text += draft.motion ? " Cameras reconnect with motion analysis." : " Cameras reconnect without motion analysis.";
      } else if (saved.enabled !== draft.enabled) {
        text += draft.enabled ? " Cameras reconnect and detection starts again." : " Cameras reconnect; detection is off.";
      } else if (!sameBoolMap(saved.cameras, draft.cameras)) {
        text += " Cameras reconnect for the camera change.";
      } else if (!sameMotionSensitivity(saved.sensitivity, draft.sensitivity)) {
        text += " Motion sensitivity changes reconnect cameras.";
      }
      setFeedback({ kind: "ok", text });
    } catch (err) {
      setFeedback({ kind: "error", text: (err as Error).message || "Detection settings could not be saved." });
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setDraft(saved);
    setFeedback({ kind: "info", text: "Changes reset to the saved values." });
  };

  const feedbackType = feedback?.kind === "ok" ? "success" : feedback?.kind === "info" ? "info" : feedback?.kind === "warning" ? "warning" : "error";

  return (
    <div className="detection-page" aria-busy={saving || activityLoading}>
      <header className={`detection-hero${draft.enabled ? " is-active" : " is-paused"}`}>
        <div className="detection-hero-art" aria-hidden="true">
          <span className="detection-hero-grid" />
          <span className="detection-ring detection-ring-1" />
          <span className="detection-ring detection-ring-2" />
          <span className="detection-ring detection-ring-3" />
          <span className="detection-scan" />
        </div>
        <div className="detection-hero-top">
          <div className="detection-hero-copy">
            <span className="detection-kicker">
              <RadarChartOutlined aria-hidden="true" /> Detection control center
            </span>
            <h1 className="detection-title">Detection</h1>
            <p className="detection-lede">
              Control motion analysis, detection types and per-camera detection. Recordings and uploads always carry on.
            </p>
          </div>
          <div className={`detection-master-card${draft.enabled ? "" : " is-off"}`}>
            <div className="detection-master-copy">
              <div className="detection-master-head">
                <label htmlFor="detection-enable" className="detection-master-label">
                  Enable detection
                </label>
                <span className={`detection-status-pill${draft.enabled ? " is-on" : " is-off"}`} role="status" aria-live="polite">
                  <span className="detection-status-dot" aria-hidden="true" />
                  {draft.enabled ? "Detection active" : "Detection paused"}
                </span>
              </div>
              <p className="detection-master-help">
                Master switch for motion analysis, tracked objects and events. Recording and uploads carry on either way.
              </p>
            </div>
            <Switch
              id="detection-enable"
              className="detection-master-switch"
              checked={draft.enabled}
              onChange={(on) => update({ enabled: on })}
              disabled={saving}
              aria-label="Enable detection"
            />
          </div>
        </div>
      </header>

      {settings.persistent === false && (
        <Alert
          className="detection-persistent-notice"
          type="warning"
          showIcon
          title="Changes here last until the next restart. Set node.settings_file to keep them."
        />
      )}

      <form className="detection-form" onSubmit={save} noValidate aria-label="Detection settings">
        <div className={`detection-actionbar${masterOff ? " is-off" : ""}`}>
          {masterOff && (
            <Alert
              className="detection-off-callout"
              type="warning"
              showIcon
              title="Detection is off — recordings and uploads continue; motion analysis, tracked objects and events stop."
            />
          )}
          <div className="detection-actionbar-row">
            <div className="detection-action-status" role="status" aria-live="polite">
              {dirty ? (
                <span className="detection-dirty">
                  <span className="detection-dirty-dot" aria-hidden="true" /> Unsaved changes
                </span>
              ) : (
                <span className="detection-clean">
                  <CheckCircleOutlined aria-hidden="true" /> All changes saved
                </span>
              )}
            </div>
            <div className="detection-action-buttons">
              <Button icon={<UndoOutlined aria-hidden="true" />} onClick={reset} disabled={!dirty || saving} type="default">
                Reset
              </Button>
              <Button type="primary" htmlType="submit" icon={<SaveOutlined aria-hidden="true" />} loading={saving} disabled={!dirty || saving}>
                Save changes
              </Button>
            </div>
          </div>
        </div>

        {feedback && (
          <Alert
            className="detection-feedback"
            type={feedbackType}
            showIcon
            title={
              <span role="status" aria-live="polite">
                {feedback.text}
              </span>
            }
          />
        )}

        {settingsError && (
          <Alert
            className="detection-refresh-error"
            type="warning"
            showIcon
            title="Detection settings could not be refreshed."
            description={settingsError}
            action={
              <Button size="small" onClick={() => void reloadSettings()} loading={settingsReloading}>
                Try again
              </Button>
            }
          />
        )}

        <ActivityDashboard
          activity={activity}
          error={activityError}
          loading={activityLoading}
          reloading={activityReloading}
          reload={reloadActivity}
          masterOn={draft.enabled}
          motionOn={draft.motion}
          detectionOn={draft.detection}
          eventsOn={draft.events}
          enabledTypes={enabledTypes}
          totalTypes={typeKeys.length}
          enabledCameras={enabledCameras}
          totalCameras={cameraNames.length}
        />

        <fieldset className="detection-fieldset" disabled={masterOff}>
          <section
            className={`detection-section detection-sensitivity-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-sensitivity-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-sensitivity-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <SlidersOutlined />
                  </span>
                  Sensitivity
                </h2>
                <p className="detection-section-sub">
                  Lower values are more sensitive. Raise them to ignore small flickers from sensor noise, rain or
                  night-time lighting so fewer false motion events are kept. Changing motion threshold or minimum motion
                  area reconnects cameras.
                </p>
              </div>
              <span
                className={`detection-section-chip detection-sensitivity-chip${sensitivityPreset === "custom" ? " is-custom" : ""}`}
              >
                {sensitivityName}
              </span>
            </div>
            <div className="detection-sensitivity-presets" role="group" aria-label="Sensitivity presets">
              {SENSITIVITY_PRESETS.map((preset) => {
                const active = sensitivityPreset === preset.key;
                return (
                  <Button
                    key={preset.key}
                    className={`detection-preset-btn${active ? " is-active" : ""}`}
                    type="default"
                    aria-pressed={active}
                    data-preset={preset.key}
                    onClick={() => applyPreset(preset.key)}
                    disabled={locked}
                  >
                    <span className="detection-preset-copy">
                      <span className="detection-preset-label">{preset.label}</span>
                      <span className="detection-preset-hint">{preset.hint}</span>
                    </span>
                  </Button>
                );
              })}
            </div>
            <div className="detection-sensitivity-grid">
              {SENSITIVITY_CONTROLS.map((control) => {
                const lim = SENSITIVITY_LIMITS[control.key];
                const value = draft.sensitivity[control.key];
                const helpId = `${control.id}-help`;
                return (
                  <article
                    key={control.key}
                    className={`detection-sensitivity-card detection-card${locked ? " is-disabled" : ""}`}
                    aria-label={control.label}
                  >
                    <div className="detection-sensitivity-top">
                      <label htmlFor={control.id} className="detection-sensitivity-label">
                        {control.label}
                      </label>
                      <span className="detection-sensitivity-range" aria-hidden="true">
                        {control.range}
                      </span>
                    </div>
                    <p id={helpId} className="detection-sensitivity-help">
                      {control.help}
                    </p>
                    <div className="detection-sensitivity-controls">
                      <div className="detection-sensitivity-slider-wrap">
                        <Slider
                          className="detection-sensitivity-slider"
                          min={lim.min}
                          max={lim.max}
                          step={lim.step}
                          value={value}
                          onChange={(v) => setSensitivity(control.key, typeof v === "number" ? v : null)}
                          disabled={locked}
                          tooltip={{ formatter: (v) => control.format(v ?? 0) }}
                          ariaLabelForHandle={control.label}
                          ariaDescribedByForHandle={helpId}
                        />
                        <div className="detection-sensitivity-scale" aria-hidden="true">
                          <span>{control.minLabel}</span>
                          <span>{control.maxLabel}</span>
                        </div>
                      </div>
                      <InputNumber
                        id={control.id}
                        className="detection-sensitivity-input"
                        min={lim.min}
                        max={lim.max}
                        step={lim.step}
                        precision={lim.precision}
                        value={value}
                        suffix={lim.suffix}
                        onChange={(v) => setSensitivity(control.key, typeof v === "number" ? v : null)}
                        onBlur={() => syncSensitivity(control.key)}
                        disabled={locked}
                        aria-describedby={helpId}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section
            className={`detection-section detection-types-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-types-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-types-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <TagsOutlined />
                  </span>
                  Detection types
                </h2>
                <p className="detection-section-sub">
                  Choose which detections are kept. The built-in motion detector is always listed; model labels apply when a
                  detection model produces them.
                </p>
              </div>
              <span className="detection-section-chip">
                {enabledTypes} of {typeKeys.length} enabled
              </span>
            </div>
            <div className="detection-type-grid">
              {typeKeys.map((key) => {
                const title = typeTitle(key);
                const on = draft.types[key] !== false;
                const motionKey = key === "motion";
                return (
                  <article
                    key={key}
                    className={`detection-type-card detection-card${on ? " is-on" : " is-off"}${locked ? " is-disabled" : ""}`}
                    aria-label={title}
                  >
                    <div className="detection-type-icon" aria-hidden="true">
                      {motionKey ? <AimOutlined /> : <ScanOutlined />}
                    </div>
                    <div className="detection-type-copy">
                      <div className="detection-type-head">
                        <h3 className="detection-type-title">{title}</h3>
                        <span className={`detection-chip${on ? " is-on" : " is-off"}`}>{on ? "On" : "Off"}</span>
                      </div>
                      <p className="detection-type-help">{typeHelp(key)}</p>
                      {motionKey && <span className="detection-type-builtin">Built-in</span>}
                    </div>
                    <Switch
                      id={`detection-type-${key}`}
                      checked={on}
                      onChange={(v) => setType(key, v)}
                      disabled={locked}
                      aria-label={title}
                    />
                  </article>
                );
              })}
            </div>
          </section>

          <section
            className={`detection-section detection-stages-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-stages-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-stages-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <NodeIndexOutlined />
                  </span>
                  Detection stages
                </h2>
                <p className="detection-section-sub">
                  The pipeline from camera frames to kept events. Each stage can be switched off on its own.
                </p>
              </div>
              <span className="detection-section-chip">Recordings always continue</span>
            </div>
            <div className="detection-stage-grid">
              {(
                [
                  {
                    key: "motion",
                    title: "Analyse video for motion",
                    icon: <RadarChartOutlined />,
                    help: "Finds what moves, to trigger detection and show it in the live view and timeline.",
                    why: "Runs ffmpeg on every camera and is the heaviest of these.",
                  },
                  {
                    key: "detection",
                    title: "Follow what moves",
                    icon: <NodeIndexOutlined />,
                    help: "Matches motion from picture to picture and gives each object a track.",
                    why: "Cheap by itself. A detection model, when one is set up, is the costly part.",
                  },
                  {
                    key: "events",
                    title: "Keep events",
                    icon: <ThunderboltOutlined />,
                    help: "Saves each tracked object with its score, box and picture for the events API and UI.",
                    why: "Off still records video; only the event list and its pictures are dropped.",
                  },
                ] as const
              ).map((stage) => {
                const on = draft[stage.key] !== false;
                return (
                  <article
                    key={stage.key}
                    className={`detection-stage-card detection-card${on ? " is-on" : " is-off"}${locked ? " is-disabled" : ""}`}
                    aria-label={stage.title}
                  >
                    <div className="detection-stage-top">
                      <span className="detection-stage-icon" aria-hidden="true">
                        {stage.icon}
                      </span>
                      <span className={`detection-chip${on ? " is-on" : " is-off"}`}>{on ? "On" : "Off"}</span>
                      <Switch
                        id={`detection-stage-${stage.key}`}
                        checked={on}
                        onChange={(v) => update({ [stage.key]: v })}
                        disabled={locked}
                        aria-label={stage.title}
                      />
                    </div>
                    <h3 className="detection-stage-title">{stage.title}</h3>
                    <p className="detection-stage-help">{stage.help}</p>
                    <p className="detection-stage-why">{stage.why}</p>
                  </article>
                );
              })}
            </div>
            <div className="detection-context-warnings">
              {!draft.motion && (
                <Alert
                  className="detection-warning"
                  type="warning"
                  showIcon
                  title="Cameras reconnect without motion analysis."
                  description="While motion analysis is off there are no new events and the live view and timeline show no motion."
                />
              )}
              {!draft.detection && (
                <Alert
                  className="detection-warning"
                  type="warning"
                  showIcon
                  title="Tracking and events pause."
                  description="While Follow what moves is off, objects are not matched into tracks and no new events are kept."
                />
              )}
              {!draft.events && (
                <Alert
                  className="detection-warning"
                  type="warning"
                  showIcon
                  title="Recordings continue without new events."
                  description="While Keep events is off, tracked objects are not kept; the event list and its pictures stop updating."
                />
              )}
            </div>
          </section>

          <section
            className={`detection-section detection-cameras-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-cameras-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-cameras-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <VideoCameraOutlined />
                  </span>
                  Detection by camera
                </h2>
                <p className="detection-section-sub">
                  Switch detection off for a single camera without touching the others. That camera keeps recording and
                  uploading.
                </p>
              </div>
              <span className="detection-section-chip">
                {enabledCameras} of {cameraNames.length} cameras on
              </span>
            </div>
            {cameraNames.length === 0 ? (
              <div className="detection-cameras-empty">
                <span className="detection-cameras-empty-icon" aria-hidden="true">
                  <VideoCameraOutlined />
                </span>
                <div>
                  <p className="detection-cameras-empty-title">No cameras are in the pool yet.</p>
                  <p className="detection-cameras-empty-text">
                    Cameras appear here once they are added.{" "}
                    <Link to="/settings?tab=cameras">Open Settings to find cameras</Link>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="detection-camera-grid">
                {cameraNames.map((name) => {
                  const pretty = cameraTitle(name);
                  const on = draft.cameras[name] !== false;
                  const latestEvent = latest[name];
                  const count = activity?.cameraCounts[name] ?? 0;
                  const recentOnly = activity?.cameraCountSource === "recent";
                  const motionNow = draft.enabled && draft.motion && on && (activity?.camerasWithMotion.includes(name) ?? false);
                  const foot = !activity
                    ? activityLoading
                      ? "Loading activity…"
                      : "Activity unavailable"
                    : count === 0
                      ? recentOnly
                        ? "No recent events"
                        : "No kept events yet"
                      : `${count.toLocaleString()} ${recentOnly ? "recent " : ""}${count === 1 ? "event" : "events"} kept`;
                  return (
                    <article
                      key={name}
                      className={`detection-camera-card detection-card${on && !masterOff ? " is-on" : " is-off"}${locked ? " is-disabled" : ""}`}
                      aria-label={`Detection for ${pretty}`}
                    >
                      <div className="detection-camera-top">
                        {latestEvent ? (
                          <EventThumb event={latestEvent} className="detection-camera-thumb" />
                        ) : (
                          <span className="detection-camera-thumb detection-thumb-fallback" aria-hidden="true">
                            <VideoCameraOutlined />
                          </span>
                        )}
                        <div className="detection-camera-copy">
                          <div className="detection-camera-head">
                            <h3 className="detection-camera-name">{pretty}</h3>
                            <span className={`detection-chip${on && !masterOff ? " is-on" : " is-off"}`}>
                              {masterOff ? "Paused" : on ? "On" : "Off"}
                            </span>
                          </div>
                          <div className="detection-camera-meta">
                            <span className="detection-camera-key">{name}</span>
                            {motionNow && (
                              <span className="detection-chip is-live">
                                <span className="detection-live-dot" aria-hidden="true" /> Motion now
                              </span>
                            )}
                          </div>
                        </div>
                        <Switch
                          id={`detection-camera-${name}`}
                          checked={on}
                          onChange={(v) => setCamera(name, v)}
                          disabled={locked}
                          aria-label={`Detect on ${pretty}`}
                        />
                      </div>
                      <p className="detection-camera-help">
                        Motion analysis and detections run for this camera. Recording and uploads carry on either way.
                      </p>
                      <div className="detection-camera-foot">
                        <span>{foot}</span>
                        {latestEvent && (
                          <span className="detection-camera-latest">
                            Last {new Date(latestEvent.start_time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </fieldset>
      </form>
      <p className="detection-footnote">
        <ReloadOutlined aria-hidden="true" /> Live activity refreshes every 5 seconds while this tab is visible.
      </p>
    </div>
  );
}

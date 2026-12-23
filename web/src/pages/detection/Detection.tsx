// The Detection page: a dedicated control center for the master detection
// switch, detection types, pipeline stages and per-camera detection, next to
// live activity from the events API. Edits are a draft until Save changes;
// the Detection controls live in one PUT /api/aerie/settings/extras body.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Input, InputNumber, Skeleton, Slider, Switch } from "antd";
import {
  AimOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  IdcardOutlined,
  NodeIndexOutlined,
  PlusOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  SaveOutlined,
  ScanOutlined,
  SlidersOutlined,
  TagsOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  UserOutlined,
  UsergroupAddOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { api } from "../../api";
import ActivityDashboard, { EventThumb } from "./ActivityPanels";
import {
  SENSITIVITY_LIMITS,
  SENSITIVITY_PRESETS,
  addGroup,
  cameraNamesFrom,
  cameraTitle,
  clampSensitivityValue,
  countEnabled,
  draftFrom,
  latestByCamera,
  payloadFrom,
  peopleCountLabel,
  personThumbnail,
  removeGroup,
  renameGroup,
  sameBoolMap,
  sameDraft,
  sameMotionSensitivity,
  sensitivityPresetKey,
  sensitivityPresetLabel,
  sensitivityPresetValues,
  typeHelp,
  typeKeysFrom,
  typeTitle,
  validateGroupCameras,
  validateGroupName,
} from "./model";
import { useDetectionActivity, useDetectionSettings, useLabelTypes, usePeopleCounts } from "./useDetection";
import type { DetectionSettings, Draft, Feedback, PersonSeen, SensitivityDraft } from "./types";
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

// Controls for the "People counting & faces" group inside Sensitivity. Values
// are the API's people fields displayed as pixels, a match percent and seconds.
const PEOPLE_SENSITIVITY_CONTROLS: SensitivityControl[] = [
  {
    key: "face_min_size",
    id: "sensitivity-face-min-size",
    label: "Minimum face size",
    help: "Smallest face, in pixels, counted as a face. Raise it to ignore small faces far from the camera.",
    range: "8–200 px",
    format: (v) => `${v} px`,
    minLabel: "8 px",
    maxLabel: "200 px",
  },
  {
    key: "people_match_pct",
    id: "sensitivity-people-match",
    label: "Person match threshold",
    help: "How closely a face must match a saved person to count as them. Higher is stricter and creates more unknown clusters.",
    range: "50–95%",
    format: (v) => `${v}%`,
    minLabel: "50% · looser",
    maxLabel: "95% · stricter",
  },
  {
    key: "face_merge_pct",
    id: "sensitivity-face-merge",
    label: "Unknown face merge threshold",
    help: "Every 15 minutes, unknown faces at least this alike are merged with each other or into a saved person. A merge cannot be undone; 100% turns it off.",
    range: "50–100%",
    format: (v) => (v >= 100 ? "Off" : `${v}%`),
    minLabel: "50% · looser",
    maxLabel: "100% · off",
  },
  {
    key: "people_window_seconds",
    id: "sensitivity-people-window",
    label: "Count window",
    help: "How long a sighting counts toward a camera or group total. Higher keeps someone counted longer after they leave.",
    range: "5–300 s",
    format: (v) => `${v} s`,
    minLabel: "5 s",
    maxLabel: "300 s",
  },
];

// PersonAvatar is a small round face thumbnail with an honest icon fallback
// when the picture is missing or fails to load.
function PersonAvatar({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const classes = `detection-person-avatar${className ? ` ${className}` : ""}`;
  if (!src || failed) {
    return (
      <span className={`${classes} is-fallback`} aria-hidden="true">
        <UserOutlined />
      </span>
    );
  }
  return (
    <img
      className={classes}
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

// PersonChips lists the people counted for a camera or group: thumbnail,
// display name and a known/unknown chip.
function PersonChips({ people, label }: { people: PersonSeen[]; label: string }) {
  if (people.length === 0) return null;
  return (
    <ul className="detection-people-chips" aria-label={label}>
      {people.map((person, i) => (
        <li key={`${person.id || "person"}-${i}`} className="detection-person-chip">
          <PersonAvatar src={personThumbnail(person)} />
          <span className="detection-person-name">
            {(typeof person.name === "string" ? person.name.trim() : "") || "Unknown face"}
          </span>
          <span className={`detection-chip ${person.known ? "is-on" : "is-off"}`}>
            {person.known ? "Known" : "Unknown"}
          </span>
        </li>
      ))}
    </ul>
  );
}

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
  const [groupName, setGroupName] = useState("");
  const [groupCams, setGroupCams] = useState<string[]>([]);
  const [groupError, setGroupError] = useState<string>();
  const [renamingGroup, setRenamingGroup] = useState<string>();
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string>();

  // A fresh settings read (after Save or from a reload) becomes the draft.
  useEffect(() => {
    setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- savedKey tracks saved's content.
  }, [savedKey]);

  const dirty = !sameDraft(draft, saved);
  const masterOff = !draft.enabled;
  const locked = masterOff || saving;

  const { activity, error: activityError, loading: activityLoading, reloading: activityReloading, reload: reloadActivity } = activityQuery;
  const peopleQuery = usePeopleCounts(draft.people);
  const people = peopleQuery.data;
  const peopleActive = people?.enabled === true;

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
    // Presets cover motion and detection thresholds; people counting keeps
    // whatever the user chose for faces and counts.
    setDraft((d) => ({
      ...d,
      sensitivity: {
        ...sensitivity,
        face_min_size: d.sensitivity.face_min_size,
        people_match_pct: d.sensitivity.people_match_pct,
        face_merge_pct: d.sensitivity.face_merge_pct,
        people_window_seconds: d.sensitivity.people_window_seconds,
      },
    }));
    setFeedback(undefined);
  };

  const toggleGroupCamera = (name: string, on: boolean) => {
    setGroupCams((prev) => (on ? [...prev.filter((c) => c !== name), name] : prev.filter((c) => c !== name)));
    setGroupError(undefined);
  };

  const addGroupToDraft = () => {
    const nameError = validateGroupName(groupName, draft.groups);
    if (nameError) {
      setGroupError(nameError);
      return;
    }
    const camerasError = validateGroupCameras(groupCams);
    if (camerasError) {
      setGroupError(camerasError);
      return;
    }
    const name = groupName.trim();
    const cameras = [...groupCams];
    setDraft((d) => ({ ...d, groups: addGroup(d.groups, name, cameras) }));
    setGroupName("");
    setGroupCams([]);
    setGroupError(undefined);
    setFeedback(undefined);
  };

  const removeGroupFromDraft = (name: string) => {
    setDraft((d) => ({ ...d, groups: removeGroup(d.groups, name) }));
    if (renamingGroup === name) {
      setRenamingGroup(undefined);
      setRenameError(undefined);
    }
    setFeedback(undefined);
  };

  const startRenameGroup = (name: string) => {
    setRenamingGroup(name);
    setRenameValue(name);
    setRenameError(undefined);
  };

  const cancelRenameGroup = () => {
    setRenamingGroup(undefined);
    setRenameValue("");
    setRenameError(undefined);
  };

  const commitRenameGroup = () => {
    if (renamingGroup === undefined) return;
    const error = validateGroupName(renameValue, draft.groups, renamingGroup);
    if (error) {
      setRenameError(error);
      return;
    }
    const oldName = renamingGroup;
    const nextName = renameValue.trim();
    setDraft((d) => ({ ...d, groups: renameGroup(d.groups, oldName, nextName) }));
    setRenamingGroup(undefined);
    setRenameValue("");
    setRenameError(undefined);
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

  const renderSensitivityCard = (control: SensitivityControl) => {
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
  };

  const groupEntries = Object.entries(draft.groups);
  const groupCountLabel = (group: string): string => {
    if (!draft.people) return "Combined count shows when Count people is on.";
    if (!peopleActive) {
      return peopleQuery.error
        ? "Combined count unavailable."
        : people
          ? "Save changes to see combined counts."
          : "Loading combined count…";
    }
    const combined = people?.groups?.[group];
    if (!combined) return "Save changes to see the combined count.";
    return `${peopleCountLabel(combined.count)} counted now`;
  };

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
                <span
                  className={`detection-status-pill${draft.enabled && !settings.detection_paused ? " is-on" : " is-off"}`}
                  role="status"
                  aria-live="polite"
                >
                  <span className="detection-status-dot" aria-hidden="true" />
                  {!draft.enabled ? "Detection paused" : settings.detection_paused ? "Paused on battery" : "Detection active"}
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

      <div className="detection-master-card detection-battery-card">
        <div className="detection-master-copy">
          <div className="detection-master-head">
            <label htmlFor="detection-pause-battery" className="detection-master-label">
              Pause on battery
            </label>
          </div>
          <p className="detection-master-help">
            Stops motion, object, face and sound detection while this device runs on battery, with no charger or AC
            power. Recording and uploads carry on. Devices without a battery are not affected.
          </p>
        </div>
        <Switch
          id="detection-pause-battery"
          className="detection-master-switch"
          checked={draft.pause_on_battery}
          onChange={(on) => update({ pause_on_battery: on })}
          disabled={saving}
          aria-label="Pause on battery"
        />
      </div>
      {settings.detection_paused && (
        <Alert
          className="detection-persistent-notice"
          type="warning"
          showIcon
          title="Detection is paused: this device is running on battery."
        />
      )}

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
              {SENSITIVITY_CONTROLS.map(renderSensitivityCard)}
            </div>
            <div className="detection-sensitivity-people">
              <div className="detection-subhead">
                <h3 id="detection-people-sensitivity-title" className="detection-subhead-title">
                  <span className="detection-subhead-icon" aria-hidden="true">
                    <IdcardOutlined />
                  </span>
                  People counting &amp; faces
                </h3>
                <p className="detection-subhead-help">
                  Used when Count people is on. Faces smaller than the minimum size are ignored; a face must reach the
                  match threshold to count as a known person; sightings within the count window combine into camera and
                  group totals.
                </p>
              </div>
              <div
                className="detection-sensitivity-grid"
                role="group"
                aria-label="People counting and faces sensitivity"
              >
                {PEOPLE_SENSITIVITY_CONTROLS.map(renderSensitivityCard)}
              </div>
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

          <section
            className={`detection-section detection-people-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-people-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-people-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <TeamOutlined />
                  </span>
                  People counter
                </h2>
                <p className="detection-section-sub">
                  Counts faces in detections and combines counts across camera groups. Off by default. Recording and
                  detection are unaffected.
                </p>
              </div>
              <span className="detection-section-chip">{draft.people ? "Counting people" : "Off"}</span>
            </div>
            <article
              className={`detection-people-toggle detection-card${draft.people ? " is-on" : " is-off"}${locked ? " is-disabled" : ""}`}
              aria-label="People counting toggle"
            >
              <div className="detection-people-toggle-copy">
                <label htmlFor="detection-people-enable" className="detection-people-toggle-label">
                  Count people
                </label>
                <p className="detection-people-toggle-help">
                  Counts faces in detections and combines counts across camera groups. Off by default. Recording and
                  detection are unaffected.
                </p>
              </div>
              <Switch
                id="detection-people-enable"
                checked={draft.people}
                onChange={(v) => update({ people: v })}
                disabled={locked}
                aria-label="Count people"
              />
            </article>
            {draft.people ? (
              <div className="detection-people-live" aria-live="polite">
                {peopleQuery.error && (
                  <Alert
                    className="detection-people-error"
                    type="error"
                    showIcon
                    title="People counts could not be read"
                    description={
                      <div className="detection-people-error-body">
                        <span>{peopleQuery.error}</span>
                        <Button size="small" onClick={peopleQuery.reload} loading={peopleQuery.reloading}>
                          Try again
                        </Button>
                      </div>
                    }
                  />
                )}
                {!people && !peopleQuery.error && (
                  <div className="detection-people-loading" role="status">
                    <Skeleton active paragraph={{ rows: 2 }} title={{ width: 180 }} />
                    <span className="sr-only">Loading people counts…</span>
                  </div>
                )}
                {people && !people.enabled && (
                  <Alert
                    className="detection-people-unavailable"
                    type="info"
                    showIcon
                    title={saved.people ? "People counting is not active on the node yet." : "People counting is not saved yet."}
                    description={
                      saved.people
                        ? "The node reports people counting off. Check that Count people is on in the saved settings, then try again."
                        : "Save changes to start counting people on cameras and groups."
                    }
                    action={
                      <Button size="small" onClick={peopleQuery.reload} loading={peopleQuery.reloading}>
                        Try again
                      </Button>
                    }
                  />
                )}
                {people && people.enabled && (
                  <>
                    <div className="detection-people-live-head">
                      <h3 className="detection-subhead-title">Live people counts</h3>
                      <span className="detection-section-chip">Refreshes every 5 seconds</span>
                    </div>
                    {cameraNames.length === 0 ? (
                      <p className="detection-panel-note">No cameras are in the pool yet, so there is nobody to count.</p>
                    ) : (
                      <ul className="detection-people-grid" aria-label="People by camera">
                        {cameraNames.map((name) => {
                          const entry = people.cameras?.[name];
                          const count =
                            typeof entry?.count === "number" && Number.isFinite(entry.count) ? entry.count : 0;
                          const list = Array.isArray(entry?.people) ? entry.people : [];
                          const pretty = cameraTitle(name);
                          return (
                            <li key={name}>
                              <article className="detection-people-card detection-card" aria-label={`People on ${pretty}`}>
                                <div className="detection-people-card-head">
                                  <span className="detection-people-icon" aria-hidden="true">
                                    <TeamOutlined />
                                  </span>
                                  <div className="detection-people-card-copy">
                                    <h3 className="detection-people-card-name">{pretty}</h3>
                                    <span className="detection-camera-key">{name}</span>
                                  </div>
                                  <span className="detection-people-count">
                                    <strong>{count}</strong>
                                    <span>{count === 1 ? "person" : "people"}</span>
                                  </span>
                                </div>
                                {list.length > 0 ? (
                                  <PersonChips people={list} label={`People seen on ${pretty}`} />
                                ) : (
                                  <p className="detection-people-none">No one counted here right now.</p>
                                )}
                              </article>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {groupEntries.length > 0 && (
                      <p className="detection-people-note">
                        Combined counts for your camera groups appear on each group below.
                      </p>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="detection-people-off">
                <span className="detection-people-off-icon" aria-hidden="true">
                  <TeamOutlined />
                </span>
                <div>
                  <p className="detection-people-off-title">People counting is off</p>
                  <p className="detection-people-off-text">
                    Turn on Count people and save to see live counts per camera and combined counts for camera groups.
                    Recording and detection are unaffected.
                  </p>
                </div>
              </div>
            )}
          </section>

          <section
            className={`detection-section detection-groups-section${masterOff ? " is-disabled" : ""}`}
            aria-labelledby="detection-groups-title"
          >
            <div className="detection-section-head">
              <div>
                <h2 id="detection-groups-title" className="detection-section-title">
                  <span className="detection-section-icon" aria-hidden="true">
                    <UsergroupAddOutlined />
                  </span>
                  Camera groups
                </h2>
                <p className="detection-section-sub">
                  Group cameras that see the same room or doorway so people counts combine across them. Groups are
                  saved with the rest of the Detection controls.
                </p>
              </div>
              <span className="detection-section-chip">
                {groupEntries.length} {groupEntries.length === 1 ? "group" : "groups"}
              </span>
            </div>
            {groupEntries.length === 0 ? (
              <div className="detection-groups-empty">
                <span className="detection-groups-empty-icon" aria-hidden="true">
                  <UsergroupAddOutlined />
                </span>
                <p>No camera groups yet. Group cameras in the same room to combine their people count.</p>
              </div>
            ) : (
              <div className="detection-group-grid">
                {groupEntries.map(([name, cams]) => {
                  const combined = draft.people && peopleActive ? people?.groups?.[name] : undefined;
                  const combinedPeople = Array.isArray(combined?.people) ? combined.people : [];
                  const combinedCount =
                    typeof combined?.count === "number" && Number.isFinite(combined.count) ? combined.count : undefined;
                  const editing = renamingGroup === name;
                  return (
                    <article key={name} className="detection-group-card detection-card" aria-label={`Camera group ${name}`}>
                      <div className="detection-group-head">
                        {editing ? (
                          <div className="detection-group-rename">
                            <Input
                              size="small"
                              value={renameValue}
                              onChange={(e) => {
                                setRenameValue(e.target.value);
                                setRenameError(undefined);
                              }}
                              onPressEnter={(e) => {
                                e.preventDefault();
                                commitRenameGroup();
                              }}
                              aria-label={`New name for group ${name}`}
                              aria-invalid={renameError ? true : undefined}
                              aria-describedby={renameError ? "detection-group-rename-error" : undefined}
                              autoFocus
                            />
                            <div className="detection-group-rename-actions">
                              <Button size="small" type="primary" onClick={commitRenameGroup}>
                                Save name
                              </Button>
                              <Button size="small" onClick={cancelRenameGroup}>
                                Cancel
                              </Button>
                            </div>
                            {renameError && (
                              <p id="detection-group-rename-error" className="detection-group-error" role="alert">
                                {renameError}
                              </p>
                            )}
                          </div>
                        ) : (
                          <>
                            <h3 className="detection-group-name">{name}</h3>
                            <div className="detection-group-actions">
                              <Button
                                size="small"
                                type="text"
                                icon={<EditOutlined aria-hidden="true" />}
                                onClick={() => startRenameGroup(name)}
                                aria-label={`Rename group ${name}`}
                              >
                                Rename
                              </Button>
                              <Button
                                size="small"
                                type="text"
                                icon={<DeleteOutlined aria-hidden="true" />}
                                onClick={() => removeGroupFromDraft(name)}
                                aria-label={`Remove group ${name}`}
                              >
                                Remove
                              </Button>
                            </div>
                          </>
                        )}
                      </div>
                      <div className="detection-group-cams">
                        {cams.map((cam) => (
                          <span key={cam} className="detection-group-cam">
                            <VideoCameraOutlined aria-hidden="true" /> {cameraTitle(cam)}
                          </span>
                        ))}
                      </div>
                      <div className="detection-group-combined">
                        {combined && combinedCount !== undefined ? (
                          <>
                            <div className="detection-group-total">
                              <TeamOutlined aria-hidden="true" />
                              <strong>{combinedCount}</strong>
                              <span>{combinedCount === 1 ? "person" : "people"} counted now</span>
                            </div>
                            <PersonChips people={combinedPeople} label={`People counted in ${name}`} />
                          </>
                        ) : (
                          <p className="detection-group-count-note">{groupCountLabel(name)}</p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            <div className="detection-add-group" role="group" aria-label="Add camera group">
              <h3 className="detection-subhead-title">
                <PlusOutlined aria-hidden="true" /> Add group
              </h3>
              <div className="detection-add-group-row">
                <div className="detection-add-group-field">
                  <label htmlFor="detection-group-name-input" className="detection-add-group-label">
                    Group name
                  </label>
                  <Input
                    id="detection-group-name-input"
                    placeholder="e.g. Front porch"
                    value={groupName}
                    onChange={(e) => {
                      setGroupName(e.target.value);
                      setGroupError(undefined);
                    }}
                    onPressEnter={(e) => {
                      e.preventDefault();
                      addGroupToDraft();
                    }}
                    disabled={locked}
                    aria-label="Group name"
                    aria-invalid={groupError ? true : undefined}
                    aria-describedby={groupError ? "detection-add-group-error" : undefined}
                    status={groupError ? "error" : undefined}
                  />
                </div>
                <div className="detection-add-group-field">
                  <span className="detection-add-group-label" id="detection-add-group-cams-label">
                    Cameras
                  </span>
                  {cameraNames.length === 0 ? (
                    <p className="detection-add-group-empty">
                      No cameras have been added yet.{" "}
                      <Link to="/settings?tab=cameras">Open Settings to add cameras</Link>.
                    </p>
                  ) : (
                    <div
                      className="detection-add-group-cams"
                      role="group"
                      aria-labelledby="detection-add-group-cams-label"
                    >
                      {cameraNames.map((name) => {
                        const pretty = cameraTitle(name);
                        return (
                          <Checkbox
                            key={name}
                            checked={groupCams.includes(name)}
                            onChange={(e) => toggleGroupCamera(name, e.target.checked)}
                            disabled={locked}
                            aria-label={`Include ${pretty} in group`}
                          >
                            {pretty}
                          </Checkbox>
                        );
                      })}
                    </div>
                  )}
                </div>
                <Button
                  className="detection-add-group-btn"
                  type="default"
                  icon={<PlusOutlined aria-hidden="true" />}
                  onClick={addGroupToDraft}
                  disabled={locked || cameraNames.length === 0}
                >
                  Add group
                </Button>
              </div>
              {groupError && (
                <p id="detection-add-group-error" className="detection-group-error" role="alert">
                  {groupError}
                </p>
              )}
            </div>
          </section>
        </fieldset>
      </form>
      <p className="detection-footnote">
        <ReloadOutlined aria-hidden="true" /> Live activity refreshes every 5 seconds while this tab is visible. People
        counts refresh every 5 seconds while Count people is on.
      </p>
    </div>
  );
}

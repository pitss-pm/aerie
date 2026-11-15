// The live half of the Detection page: summary tiles, the pipeline flow,
// the label mix and the recent-detections feed. Everything here comes from
// the events API and the overview; loading, empty and error states are shown
// as they are, never filled in.
import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button, Skeleton } from "antd";
import {
  ArrowRightOutlined,
  NodeIndexOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  TagsOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { cameraTitle, prettyLabel, scoreLabel, timeAgo } from "./model";
import type { ActivityData, DetectionEvent } from "./types";

export type ActivityDashboardProps = {
  activity?: ActivityData;
  error?: string;
  loading: boolean;
  reloading: boolean;
  reload: () => void;
  masterOn: boolean;
  motionOn: boolean;
  detectionOn: boolean;
  eventsOn: boolean;
  enabledTypes: number;
  totalTypes: number;
  enabledCameras: number;
  totalCameras: number;
};

export default function ActivityDashboard(props: ActivityDashboardProps) {
  const { activity, error, loading, reloading, reload } = props;
  return (
    <>
      <SummaryTiles {...props} />
      <div className="detection-dashboard">
        <div className="detection-dash-main">
          <PipelineCard {...props} />
          <LabelMixCard activity={activity} loading={loading} error={error} />
        </div>
        <div className="detection-dash-side">
          <RecentFeedCard
            activity={activity}
            error={error}
            loading={loading}
            reloading={reloading}
            reload={reload}
            masterOn={props.masterOn}
            eventsOn={props.eventsOn}
          />
        </div>
      </div>
    </>
  );
}

function SummaryTiles({
  activity,
  masterOn,
  motionOn,
  enabledTypes,
  totalTypes,
  enabledCameras,
  totalCameras,
}: ActivityDashboardProps) {
  const detecting = masterOn && motionOn ? enabledCameras : 0;
  const todayValue = activity ? (activity.today ?? "—") : "—";
  const todayLabel =
    activity && !activity.summaryOk ? "events today (summary unavailable)" : "events today";
  return (
    <div className="detection-tiles" role="group" aria-label="Detection summary">
      <article className={`detection-tile detection-tile-teal${masterOn ? "" : " is-muted"}`}>
        <span className="detection-tile-icon" aria-hidden="true">
          <RadarChartOutlined />
        </span>
        <div className="detection-tile-body">
          <div className="detection-tile-value">{masterOn ? "Active" : "Paused"}</div>
          <div className="detection-tile-label">Detection master switch</div>
        </div>
      </article>
      <article className="detection-tile detection-tile-blue">
        <span className="detection-tile-icon" aria-hidden="true">
          <ThunderboltOutlined />
        </span>
        <div className="detection-tile-body">
          <div className="detection-tile-value">{todayValue}</div>
          <div className="detection-tile-label">{todayLabel}</div>
        </div>
      </article>
      <article className="detection-tile detection-tile-green">
        <span className="detection-tile-icon" aria-hidden="true">
          <TagsOutlined />
        </span>
        <div className="detection-tile-body">
          <div className="detection-tile-value">
            {enabledTypes} of {totalTypes}
          </div>
          <div className="detection-tile-label">detection types enabled</div>
        </div>
      </article>
      <article className="detection-tile detection-tile-amber">
        <span className="detection-tile-icon" aria-hidden="true">
          <VideoCameraOutlined />
        </span>
        <div className="detection-tile-body">
          <div className="detection-tile-value">
            {detecting} of {totalCameras}
          </div>
          <div className="detection-tile-label">cameras detecting</div>
        </div>
      </article>
    </div>
  );
}

type Stage = {
  key: string;
  name: string;
  detail: string;
  state: string;
  icon: ReactNode;
  lit: boolean;
};

function pipelineStages({
  masterOn,
  motionOn,
  detectionOn,
  eventsOn,
  enabledTypes,
  totalTypes,
  enabledCameras,
  totalCameras,
}: Pick<
  ActivityDashboardProps,
  "masterOn" | "motionOn" | "detectionOn" | "eventsOn" | "enabledTypes" | "totalTypes" | "enabledCameras" | "totalCameras"
>): Stage[] {
  const framesLit = totalCameras > 0;
  const motionLit = framesLit && masterOn && motionOn && enabledCameras > 0;
  const typesLit = motionLit && detectionOn && enabledTypes > 0;
  const trackingLit = typesLit;
  const eventsLit = trackingLit && eventsOn;
  return [
    {
      key: "frames",
      name: "Camera frames",
      detail: totalCameras ? `${enabledCameras} of ${totalCameras} analysing` : "No cameras yet",
      state: framesLit ? "Streaming" : "Idle",
      icon: <VideoCameraOutlined />,
      lit: framesLit,
    },
    {
      key: "motion",
      name: "Motion",
      detail: "Analyse video for motion",
      state: !masterOn ? "Paused" : !totalCameras ? "Idle" : !motionOn ? "Off" : enabledCameras === 0 ? "No cameras" : "Active",
      icon: <RadarChartOutlined />,
      lit: motionLit,
    },
    {
      key: "types",
      name: "Detection types",
      detail: `${enabledTypes} of ${totalTypes} types enabled`,
      state: !masterOn
        ? "Paused"
        : !motionLit
          ? "Waiting"
          : !detectionOn
            ? "Off"
            : enabledTypes === 0
              ? "All off"
              : "Active",
      icon: <TagsOutlined />,
      lit: typesLit,
    },
    {
      key: "tracking",
      name: "Tracking",
      detail: "Follow what moves",
      state: !masterOn ? "Paused" : !typesLit ? "Waiting" : "Active",
      icon: <NodeIndexOutlined />,
      lit: trackingLit,
    },
    {
      key: "events",
      name: "Events",
      detail: "Keep events",
      state: !masterOn ? "Paused" : !trackingLit ? "Waiting" : !eventsOn ? "Off" : "Keeping",
      icon: <ThunderboltOutlined />,
      lit: eventsLit,
    },
  ];
}

function flowNote({
  masterOn,
  motionOn,
  detectionOn,
  eventsOn,
  enabledTypes,
  totalTypes,
  enabledCameras,
  totalCameras,
}: Pick<
  ActivityDashboardProps,
  "masterOn" | "motionOn" | "detectionOn" | "eventsOn" | "enabledTypes" | "totalTypes" | "enabledCameras" | "totalCameras"
>): string {
  if (totalCameras === 0) return "No cameras are in the pool yet, so no frames reach the pipeline.";
  if (!masterOn) return "The master switch pauses motion analysis, routing and keeping events. Recordings continue.";
  if (!motionOn) return "Motion analysis is off, so camera frames do not reach detection types or tracking.";
  if (enabledCameras === 0) return "Detection is switched off for every camera, so no frames enter motion analysis.";
  if (!detectionOn) return "Follow what moves is off, so detections are not classified or tracked.";
  if (enabledTypes === 0) return `All ${totalTypes} detection types are off, so every detection is filtered out before tracking.`;
  if (!eventsOn) return "Keep events is off, so tracked objects are not kept as events. Recordings continue.";
  return "Objects flow from camera frames through motion and the enabled types to tracks and kept events.";
}

function PipelineCard(props: ActivityDashboardProps) {
  const { masterOn, motionOn, detectionOn, eventsOn, enabledTypes, enabledCameras, totalCameras } = props;
  const stages = pipelineStages(props);
  const flowActive =
    totalCameras > 0 &&
    masterOn &&
    motionOn &&
    detectionOn &&
    eventsOn &&
    enabledTypes > 0 &&
    enabledCameras > 0;
  const note = flowNote(props);
  return (
    <section className={`detection-panel detection-pipeline-card${flowActive ? " is-flowing" : ""}`} aria-labelledby="detection-pipeline-title">
      <div className="detection-panel-head">
        <div>
          <h2 id="detection-pipeline-title" className="detection-panel-title">
            <NodeIndexOutlined aria-hidden="true" /> Pipeline
          </h2>
          <p className="detection-panel-sub">Camera frames → motion → types → tracking → events</p>
        </div>
        <span className={`detection-flow-pill${flowActive ? " is-live" : ""}`} role="status">
          <span className="detection-flow-dot" aria-hidden="true" />
          {flowActive ? "Live flow" : "Flow paused"}
        </span>
      </div>
      <ol className="detection-pipeline" aria-label="Detection pipeline stages">
        {stages.map((stage, i) => (
          <li
            key={stage.key}
            className={`detection-pipe-stage${stage.lit ? " is-lit" : ""}${flowActive ? " is-flowing" : ""}`}
          >
            <div className="detection-pipe-node">
              <span className="detection-pipe-icon" aria-hidden="true">
                {stage.icon}
              </span>
              <span className="detection-pipe-name">{stage.name}</span>
              <span className="detection-pipe-detail">{stage.detail}</span>
              <span className="detection-pipe-state">{stage.state}</span>
            </div>
            {i < stages.length - 1 && (
              <span
                className={`detection-pipe-link${flowActive && stage.lit && stages[i + 1].lit ? " is-flowing" : ""}`}
                aria-hidden="true"
              />
            )}
          </li>
        ))}
      </ol>
      <p className="detection-pipeline-note">{note}</p>
    </section>
  );
}

function LabelMixCard({
  activity,
  loading,
  error,
}: {
  activity?: ActivityData;
  loading: boolean;
  error?: string;
}) {
  const max = activity ? Math.max(1, ...activity.byLabel.map((l) => l.count)) : 1;
  const labels = activity ? activity.byLabel.slice(0, 6) : [];
  return (
    <section className="detection-panel detection-labels-card" aria-labelledby="detection-labels-title">
      <div className="detection-panel-head">
        <div>
          <h2 id="detection-labels-title" className="detection-panel-title">
            <TagsOutlined aria-hidden="true" /> Label mix
          </h2>
          <p className="detection-panel-sub">
            {activity
              ? activity.labelSource === "summary"
                ? "Across kept events"
                : "From the most recent events"
              : "Waiting for activity"}
          </p>
        </div>
        {activity && activity.byLabel.length > 0 && (
          <span className="detection-panel-chip">
            {activity.byLabel.length} {activity.byLabel.length === 1 ? "label" : "labels"}
          </span>
        )}
      </div>
      {loading && !activity ? (
        <div aria-hidden="true">
          <Skeleton active title={false} paragraph={{ rows: 3 }} />
        </div>
      ) : !activity ? (
        <div className="detection-card-state" role={error ? "alert" : "status"}>
          <p>{error ? "Label mix is unavailable while the activity read fails." : "Loading activity…"}</p>
        </div>
      ) : activity.byLabel.length === 0 ? (
        <p className="detection-card-empty">No labels to show yet. Kept events will break down by label here.</p>
      ) : (
        <>
          <ul className="detection-mix-list" aria-label="Events by label">
            {labels.map((item) => (
              <li key={item.label} className="detection-mix-row">
                <div className="detection-mix-head">
                  <span className="detection-mix-name">
                    <span className={`detection-mix-swatch${item.label === "motion" ? " is-motion" : ""}`} aria-hidden="true" />
                    {item.label === "motion" ? "Motion" : prettyLabel(item.label)}
                  </span>
                  <span className="detection-mix-count">{item.count.toLocaleString()}</span>
                </div>
                <div className="detection-mix-track" aria-hidden="true">
                  <span className="detection-mix-fill" style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
          {activity.byLabel.length > labels.length && (
            <p className="detection-panel-note">
              Showing the top {labels.length} of {activity.byLabel.length} labels.
            </p>
          )}
          {!activity.summaryOk && (
            <p className="detection-panel-note">The grouped summary is unavailable, so these counts cover the latest events only.</p>
          )}
        </>
      )}
    </section>
  );
}

export function EventThumb({ event, className }: { event: DetectionEvent; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [event.id]);
  if (failed) {
    return (
      <span className={`${className ?? ""} detection-thumb-fallback`} aria-hidden="true">
        <ThunderboltOutlined />
      </span>
    );
  }
  return (
    <img
      className={className}
      src={`/api/events/${encodeURIComponent(event.id)}/thumbnail.jpg`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function RecentFeedCard({
  activity,
  error,
  loading,
  reloading,
  reload,
  masterOn,
  eventsOn,
}: {
  activity?: ActivityData;
  error?: string;
  loading: boolean;
  reloading: boolean;
  reload: () => void;
  masterOn: boolean;
  eventsOn: boolean;
}) {
  const now = activity?.fetchedAt ?? Date.now();
  const shown = activity ? activity.events.slice(0, 5) : [];
  const last = activity?.events[0];
  return (
    <section
      className={`detection-panel detection-feed-card${loading && !activity ? " is-loading" : ""}`}
      aria-labelledby="detection-feed-title"
      aria-busy={loading && !activity}
    >
      <div className="detection-panel-head">
        <div>
          <h2 id="detection-feed-title" className="detection-panel-title">
            <span className="detection-live-dot is-header" aria-hidden="true" />
            Recent detections
          </h2>
          <p className="detection-panel-sub">
            {activity
              ? `${activity.total.toLocaleString()} kept · ${Math.min(5, activity.events.length)} shown${
                  last ? ` · last ${timeAgo(last.start_time, now)}` : ""
                }`
              : "Live from the events API · updates every 5s"}
          </p>
        </div>
        <Button
          className="detection-refresh"
          type="text"
          size="small"
          icon={<ReloadOutlined />}
          loading={reloading}
          onClick={reload}
          aria-label="Refresh activity"
        >
          Refresh
        </Button>
      </div>

      {loading && !activity ? (
        <>
          <p role="status" aria-live="polite" className="detection-loading-label">
            Loading activity…
          </p>
          <div aria-hidden="true">
            <Skeleton active title={false} paragraph={{ rows: 5 }} />
          </div>
        </>
      ) : !activity ? (
        <div className="detection-feed-error" role="alert">
          <WarningOutlined className="detection-feed-error-icon" aria-hidden="true" />
          <div>
            <p className="detection-feed-error-title">Activity could not be read</p>
            <p className="detection-feed-error-text">{error ?? "The events API did not answer."}</p>
            <Button size="small" onClick={reload} loading={reloading}>
              Try again
            </Button>
          </div>
        </div>
      ) : (
        <>
          {error && (
            <Alert
              className="detection-stale-alert"
              type="warning"
              showIcon
              title="Activity could not be refreshed. Showing the last answer."
              description={error}
              action={
                <Button size="small" onClick={reload} loading={reloading}>
                  Try again
                </Button>
              }
            />
          )}
          {activity.events.length === 0 ? (
            <div className="detection-feed-empty">
              <span className="detection-feed-empty-icon" aria-hidden="true">
                <RadarChartOutlined />
              </span>
              <p className="detection-feed-empty-title">No detections yet</p>
              <p className="detection-feed-empty-text">
                {!masterOn
                  ? "Detection is paused by the master switch. Turn it on and save to start keeping events."
                  : !eventsOn
                    ? "Keep events is off, so tracked objects are not kept. Recordings carry on."
                    : "Events appear here when a camera detects motion or a tracked object."}
              </p>
            </div>
          ) : (
            <ul className="detection-feed-list" aria-label="Recent detections">
              {shown.map((e) => (
                <li key={e.id} className="detection-feed-row">
                  <EventThumb event={e} className="detection-feed-thumb" />
                  <div className="detection-feed-copy">
                    <div className="detection-feed-top">
                      <span className="detection-feed-label">{e.label === "motion" ? "Motion" : prettyLabel(e.label) || "Object"}</span>
                      <span className="detection-feed-camera">{cameraTitle(e.camera)}</span>
                    </div>
                    <div className="detection-feed-meta">
                      <span>{timeAgo(e.start_time, now)}</span>
                      {e.end_time == null && (
                        <span className="detection-feed-ongoing">
                          <span className="detection-live-dot" aria-hidden="true" /> ongoing
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="detection-feed-score" title="Detection score" aria-label={`Score ${scoreLabel(e.score)}`}>
                    {scoreLabel(e.score)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="detection-feed-foot">
            <span className="detection-feed-sync">
              <span className="detection-sync-dot" aria-hidden="true" /> Updates every 5s
            </span>
            <Link to="/events" className="detection-feed-more">
              View all events <ArrowRightOutlined aria-hidden="true" />
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

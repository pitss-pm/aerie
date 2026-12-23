import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Descriptions, Modal, Space, Tag, Tooltip, Typography } from "antd";
import HereTag from "./HereTag";
import {
  BarChartOutlined,
  CameraOutlined,
  CaretRightOutlined,
  ExclamationCircleOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LoadingOutlined,
  MutedOutlined,
  PauseOutlined,
  PictureOutlined,
  ReloadOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  UserOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import MsePlayer from "./MsePlayer";
import LiveStreamStats from "./LiveStreamStats";
import LiveZoomPan from "./LiveZoomPan";
import { useFullscreen } from "../hooks/useFullscreen";
import { useDocumentVisible } from "../hooks/useVisibility";
import { count, rate as formatRate, size } from "../lib/format";
import {
  downloadSnapshot,
  parseStreamStatus,
  playableHere,
  prettyCameraName,
  streamBadge,
  supportsAudio,
  tileState,
  whereActive,
  whereAssigned,
  type LiveCamera,
  type StreamState,
  type StreamStats,
} from "../lib/live";

type Props = {
  camera: LiveCamera;
  onClose: () => void;
};

type VideoWithPip = HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> };

function pipAvailable(): boolean {
  if (typeof document === "undefined" || typeof HTMLVideoElement === "undefined") return false;
  const doc = document as Document & { pictureInPictureEnabled?: boolean };
  const proto = HTMLVideoElement.prototype as unknown as { requestPictureInPicture?: unknown };
  return doc.pictureInPictureEnabled === true && typeof proto.requestPictureInPicture === "function";
}

// LiveCameraModal is the expanded view of one camera: a larger player with
// its controls, fullscreen, PiP, zoom, snapshot, stream stats and the camera's
// runtime details. The stream in the modal stays live while the wall is
// showing stills, and pauses with the rest of the page when the tab is hidden.
export default function LiveCameraModal({ camera: c, onClose }: Props) {
  const state = tileState(c);
  const here = playableHere(c);
  const pretty = prettyCameraName(c.name);
  const ov = c.overview;
  const runtimeState = c.runtime?.state;
  const activeNode = whereActive(c);
  const assignedNode = whereAssigned(c);

  const [paused, setPaused] = useState(false);
  const visible = useDocumentVisible();
  const streamPaused = paused || !visible;
  const [reloadKey, setReloadKey] = useState(0);
  const [muted, setMuted] = useState(true);
  const [stream, setStream] = useState<StreamState>({ status: "connecting" });
  const [snapping, setSnapping] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState<StreamStats>();
  const [resolution, setResolution] = useState<{ width: number; height: number }>();
  const [pipOk] = useState(pipAvailable);
  const [inPip, setInPip] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const { fullscreen, toggle: toggleFullscreen, exit: exitFullscreen, supportsFullScreen, error: fsError } = useFullscreen(stageRef);
  const [toast, setToast] = useState<{ kind: string; text: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const notify = useCallback((kind: "success" | "error" | "info", text: string) => {
    setToast({ kind, text });
    if (toastTimer.current !== undefined) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimer.current !== undefined) window.clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (fsError) notify("error", fsError);
  }, [fsError, notify]);

  useEffect(() => {
    setResolution(undefined);
    setStats(undefined);
    setStream({ status: "connecting" });
    setShowStats(false);
  }, [c.name]);

  useEffect(() => {
    if (!here) {
      setHasAudio(false);
      return;
    }
    let alive = true;
    void supportsAudio(c.name).then((supported) => {
      if (alive) setHasAudio(supported);
    });
    return () => {
      alive = false;
    };
  }, [c.name, here]);

  const onState = useCallback((status: string, detail?: string) => {
    setStream({ status: parseStreamStatus(status), detail });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!here) return;
      e.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [here, toggleFullscreen]);

  // Escape leaves fullscreen first; only a second Escape (not fullscreen any
  // more) closes the dialog through the modal's own keyboard handler.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      exitFullscreen();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fullscreen, exitFullscreen]);

  // Lock the screen orientation while fullscreen on devices that support it.
  useEffect(() => {
    if (typeof window === "undefined" || !window.screen) return;
    const orientation = (window.screen as Screen & { orientation?: { lock?: (o: string) => Promise<void>; unlock?: () => void } }).orientation;
    if (!orientation) return;
    if (fullscreen) {
      const el = videoRef.current;
      const width = resolution?.width || (el && el.videoWidth) || window.innerWidth;
      const height = resolution?.height || (el && el.videoHeight) || window.innerHeight;
      const mode = width >= height ? "landscape" : "portrait";
      try {
        const pending = orientation.lock?.(mode);
        if (pending && typeof pending.catch === "function") pending.catch(() => {});
      } catch {
        /* orientation lock is optional and often refused on desktop */
      }
    } else {
      try {
        orientation.unlock?.();
      } catch {
        /* ignore */
      }
    }
  }, [fullscreen, resolution]);

  useEffect(() => {
    const el = videoRef.current as VideoWithPip | null;
    if (!el || !pipOk) return;
    const onEnter = () => setInPip(true);
    const onLeave = () => setInPip(false);
    el.addEventListener("enterpictureinpicture", onEnter);
    el.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      el.removeEventListener("enterpictureinpicture", onEnter);
      el.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, [pipOk, here]);

  const takeSnapshot = async () => {
    if (snapping) return;
    setSnapping(true);
    try {
      const name = await downloadSnapshot(c.name);
      notify("success", `Snapshot saved: ${name}`);
    } catch (e) {
      notify("error", (e as Error).message);
    } finally {
      setSnapping(false);
    }
  };

  const retry = () => {
    setPaused(false);
    setReloadKey((k) => k + 1);
  };

  const togglePip = async () => {
    const el = videoRef.current as VideoWithPip | null;
    const doc = document as Document & { pictureInPictureElement?: Element | null; exitPictureInPicture?: () => Promise<void> };
    try {
      if (doc.pictureInPictureElement) {
        await doc.exitPictureInPicture?.();
        setInPip(false);
      } else if (el && typeof el.requestPictureInPicture === "function") {
        await el.requestPictureInPicture();
        setInPip(true);
      }
    } catch (e) {
      notify("error", (e as Error)?.message || "Picture in picture is not available");
    }
  };

  const failed = here && (stream.status === "error" || (runtimeState === "error" && stream.status !== "live"));
  const badge = streamPaused ? "paused" : failed ? "error" : stream.status;
  const busy = badge === "connecting" || badge === "reconnecting";
  const errorText = stream.detail || c.runtime?.last_error || "The stream is not available";
  const fps = c.runtime?.fps ?? ov?.fps;
  const memory = c.buffer?.memory_bytes ?? ov?.memory_bytes;
  const pending = c.buffer ? c.buffer.pending_bytes : (ov?.pending_bytes ?? 0);
  const pendingSegments = c.buffer?.pending_segments ?? c.buffer?.pending_count ?? ov?.pending_segments ?? 0;
  const badgeColor = badge === "error" ? "error" : badge === "live" ? "success" : badge === "paused" ? "default" : "processing";
  const videoMaxHeight = fullscreen ? "calc(100vh - 104px)" : "64vh";
  const mutedValue = hasAudio ? muted : true;

  const stateTag =
    state === "disabled" ? (
      <Tag>disabled</Tag>
    ) : state === "unassigned" ? (
      <Tag>unassigned</Tag>
    ) : state === "elsewhere" ? (
      <Tag>{activeNode ? `on ${activeNode}` : `assigned to ${assignedNode}`}</Tag>
    ) : (
      <HereTag />
    );

  const offLabel =
    state === "disabled"
      ? "Disabled in pool"
      : state === "unassigned"
        ? "Not assigned to a node"
        : activeNode
          ? `Recorded by ${activeNode}`
          : `Assigned to ${assignedNode}`;

  return (
    <Modal
      open
      onCancel={onClose}
      footer={null}
      width="min(1100px, 96vw)"
      centered
      destroyOnHidden
      keyboard={!fullscreen}
      getContainer={() => document.body}
      className="live-expand-modal"
      title={
        <Space wrap size={8}>
          <span>{pretty}</span>
          {stateTag}
          {here && <Tag color={badgeColor}>{streamBadge[badge]}</Tag>}
          {!!ov?.persons && (
            <Tag color="blue" icon={<UserOutlined />} aria-label={`${ov.persons} ${ov.persons === 1 ? "person" : "people"} in view`}>
              {ov.persons}
            </Tag>
          )}
          {ov?.motion && (
            <Tag color="orange" icon={<ThunderboltOutlined />}>
              motion
            </Tag>
          )}
        </Space>
      }
    >
      <div
        ref={stageRef}
        className={`live-expand-stage${fullscreen ? " is-fullscreen" : ""}`}
        style={
          fullscreen
            ? {
                width: "100vw",
                height: "100vh",
                padding: 16,
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                background: "#000",
                color: "#fff",
                overflow: "hidden",
              }
            : undefined
        }
      >
        <div
          className="live-expand-player"
          style={{ maxHeight: videoMaxHeight, borderRadius: fullscreen ? 0 : 12, overflow: "hidden", position: "relative", background: "#000" }}
        >
          {here ? (
            <>
              <LiveZoomPan resetKey={c.name} enabled={here}>
                <MsePlayer
                  camera={c.name}
                  videoRef={videoRef}
                  paused={streamPaused}
                  reloadKey={reloadKey}
                  muted={mutedValue}
                  label={`${pretty} live stream`}
                  onState={onState}
                  onResolution={setResolution}
                  onStats={setStats}
                  style={{ maxHeight: videoMaxHeight, aspectRatio: "16 / 9", objectFit: "contain" }}
                />
              </LiveZoomPan>
              <div className={`cam-overlay cam-overlay-${badge}`} aria-hidden="true">
                <span className={`dot ${badge === "live" ? "live" : badge}`} aria-hidden="true" />
                {streamBadge[badge]}
              </div>
              {badge === "paused" && (
                <div className="cam-center cam-paused">
                  <PauseOutlined />
                  <span>Stream paused</span>
                </div>
              )}
              {badge === "error" && (
                <div className="cam-center cam-error">
                  <ExclamationCircleOutlined />
                  <span className="cam-error-text">{errorText}</span>
                  <Button size="small" icon={<ReloadOutlined />} aria-label="Retry" onClick={retry}>
                    Retry
                  </Button>
                </div>
              )}
              {busy && (
                <div className="cam-center cam-connecting">
                  <LoadingOutlined spin />
                  <span>{badge === "reconnecting" ? "Reconnecting to stream…" : "Connecting to stream…"}</span>
                </div>
              )}
            </>
          ) : (
            <div className="cam-off live-expand-off" style={{ aspectRatio: "16 / 9", maxHeight: videoMaxHeight, width: "100%" }}>
              <VideoCameraOutlined style={{ fontSize: 44, opacity: 0.7 }} aria-hidden="true" />
              <strong>{pretty}</strong>
              <span>{offLabel}</span>
              {state === "elsewhere" && (
                <span className="live-off-note">Snapshots are only available on the node that records this camera.</span>
              )}
            </div>
          )}
          {here && showStats && (
            <LiveStreamStats stats={stats} variant="full" className="live-expand-stats" />
          )}
        </div>

        <Space wrap size={8} className="live-expand-controls" style={{ marginTop: 12, width: "100%", justifyContent: fullscreen ? "center" : "flex-start" }}>
          {here && (
            <>
              <Button
                icon={paused ? <CaretRightOutlined /> : <PauseOutlined />}
                aria-label={paused ? "Resume" : "Pause"}
                onClick={() => setPaused((p) => !p)}
              >
                {paused ? "Resume" : "Pause"}
              </Button>
              <Button icon={<ReloadOutlined />} aria-label="Reload stream" onClick={retry}>
                Reload stream
              </Button>
              {hasAudio && (
                <Tooltip title={muted ? "Unmute audio" : "Mute audio"}>
                  <Button
                    icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                    aria-label={muted ? "Unmute audio" : "Mute audio"}
                    onClick={() => setMuted((m) => !m)}
                  >
                    {muted ? "Unmute" : "Mute"}
                  </Button>
                </Tooltip>
              )}
              <Button icon={<CameraOutlined />} loading={snapping} aria-label="Snapshot" onClick={() => void takeSnapshot()}>
                Snapshot
              </Button>
              <Button
                icon={<BarChartOutlined />}
                aria-label={showStats ? "Hide stream stats" : "Show stream stats"}
                aria-pressed={showStats}
                onClick={() => setShowStats((v) => !v)}
              >
                {showStats ? "Hide stats" : "Show stats"}
              </Button>
              {pipOk && (
                <Button
                  icon={<PictureOutlined />}
                  aria-label={inPip ? "Exit picture in picture" : "Picture in picture"}
                  onClick={() => void togglePip()}
                >
                  {inPip ? "Exit PiP" : "PiP"}
                </Button>
              )}
              {supportsFullScreen && (
                <Button
                  icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                  aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                  onClick={toggleFullscreen}
                >
                  {fullscreen ? "Exit fullscreen" : "Fullscreen"}
                </Button>
              )}
            </>
          )}
          <Link
            to={`/events?cameras=${encodeURIComponent(c.name)}`}
            className="live-link-button"
            aria-label={`Events for ${pretty}`}
          >
            <ThunderboltOutlined /> Events
          </Link>
        </Space>

        {!here && <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>{offLabel}.</Typography.Paragraph>}

        {toast && (
          <div className={`live-stage-toast live-stage-toast-${toast.kind}`} role="status" aria-live="polite">
            {toast.text}
          </div>
        )}
      </div>

      {!failed && c.runtime?.last_error && (
        <Alert type="warning" showIcon style={{ marginTop: 12 }} title="Last stream error" description={c.runtime.last_error} />
      )}
      {ov?.error && !failed && <Alert type="warning" showIcon style={{ marginTop: 12 }} title="The node reports an error" description={ov.error} />}

      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2, md: 3 }}
        style={{ marginTop: 16 }}
        items={[
          { key: "state", label: "Runtime state", children: runtimeState ?? "not running here" },
          { key: "fps", label: "FPS", children: fps != null ? fps.toFixed(1) : "–" },
          { key: "lag", label: "Lag", children: here && badge === "live" && stats ? `${stats.latency.toFixed(1)} s` : "–" },
          { key: "rate", label: "Camera rate", children: ov ? formatRate(ov.rate) : "–" },
          {
            key: "motion",
            label: "Motion",
            children: ov?.motion ? (
              <Tag color="orange" icon={<ThunderboltOutlined />}>
                motion
              </Tag>
            ) : (
              <Tag>clear</Tag>
            ),
          },
          ...(c.runtime
            ? [
                { key: "source", label: "Source", children: c.runtime.source || "–" },
                { key: "restarts", label: "Restarts", children: count(c.runtime.restarts, "restart") },
              ]
            : []),
          ...(assignedNode && assignedNode !== activeNode
            ? [{ key: "assigned", label: "Assigned to", children: assignedNode }]
            : []),
          ...(activeNode ? [{ key: "active", label: "Active on", children: activeNode }] : []),
          { key: "enabled", label: "Enabled in pool", children: ov ? (ov.on ? "yes" : "no") : "–" },
          { key: "upload", label: "Upload recording", children: ov ? (ov.upload ? "on" : "off") : "–" },
          { key: "memory", label: "In memory", children: memory != null ? size(memory) : "–" },
          {
            key: "pending",
            label: "Waiting to upload",
            children: pending > 0 ? `${size(pending)} · ${count(pendingSegments, "segment")}` : "none",
          },
        ]}
      />
    </Modal>
  );
}

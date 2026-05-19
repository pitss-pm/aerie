import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Descriptions, Modal, Space, Tag, Tooltip } from "antd";
import {
  CameraOutlined,
  CaretRightOutlined,
  ExclamationCircleOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LoadingOutlined,
  MutedOutlined,
  PauseOutlined,
  ReloadOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import MsePlayer from "./MsePlayer";
import { useFullscreen } from "../hooks/useFullscreen";
import { count, rate as formatRate, size } from "../lib/format";
import {
  downloadSnapshot,
  parseStreamStatus,
  streamBadge,
  type LiveCamera,
  type Notify,
  type StreamState,
} from "../lib/live";

type Props = {
  camera: LiveCamera;
  onClose: () => void;
  onNotify: Notify;
};

// LiveCameraModal is the expanded view of one camera: a larger player with
// its controls, fullscreen, snapshot and the camera's runtime details.
export default function LiveCameraModal({ camera: c, onClose, onNotify }: Props) {
  const [paused, setPaused] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [muted, setMuted] = useState(true);
  const [stream, setStream] = useState<StreamState>({ status: "connecting" });
  const [snapping, setSnapping] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle: toggleFullscreen } = useFullscreen(stageRef);

  const here = c.running_here;
  const ov = c.overview;
  const runtimeState = c.runtime?.state;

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

  const takeSnapshot = async () => {
    setSnapping(true);
    try {
      const name = await downloadSnapshot(c.name);
      onNotify("success", `Snapshot saved: ${name}`);
    } catch (e) {
      onNotify("error", (e as Error).message);
    } finally {
      setSnapping(false);
    }
  };

  const retry = () => {
    setPaused(false);
    setReloadKey((k) => k + 1);
  };

  const failed = here && (stream.status === "error" || (runtimeState === "error" && stream.status !== "live"));
  const badge = paused ? "paused" : failed ? "error" : stream.status;
  const busy = badge === "connecting" || badge === "reconnecting";
  const errorText = stream.detail || c.runtime?.last_error || "The stream is not available";
  const fps = c.runtime?.fps ?? ov?.fps;
  const memory = c.buffer?.memory_bytes ?? ov?.memory_bytes;
  const pending = c.buffer ? c.buffer.pending_bytes : (ov?.pending_bytes ?? 0);
  const pendingSegments = c.buffer?.pending_segments ?? c.buffer?.pending_count ?? ov?.pending_segments ?? 0;
  const badgeColor = badge === "error" ? "error" : badge === "live" ? "success" : badge === "paused" ? "default" : "processing";
  const videoMaxHeight = fullscreen ? "calc(100vh - 104px)" : "64vh";

  return (
    <Modal
      open
      onCancel={onClose}
      footer={null}
      width="min(1100px, 96vw)"
      centered
      destroyOnHidden
      className="live-expand-modal"
      title={
        <Space wrap size={8}>
          <span>{c.name}</span>
          {here ? <Tag color="green">here</Tag> : <Tag>on {c.owner || "another device"}</Tag>}
          <Tag color={badgeColor}>{streamBadge[badge]}</Tag>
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
        className="live-expand-stage"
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
              <MsePlayer
                camera={c.name}
                paused={paused}
                reloadKey={reloadKey}
                muted={muted}
                onState={onState}
                style={{ maxHeight: videoMaxHeight, aspectRatio: "16 / 9", objectFit: "contain" }}
              />
              <div className={`cam-overlay cam-overlay-${badge}`}>
                <span className={`dot ${badge === "live" ? "live" : badge}`} />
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
                  <span>{errorText}</span>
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
            <div className="cam-off" style={{ aspectRatio: "16 / 9", maxHeight: videoMaxHeight, width: "100%" }}>
              <VideoCameraOutlined style={{ fontSize: 44, opacity: 0.7 }} />
              <strong>{c.name}</strong>
              <span>Recorded by {c.owner || "another device"}</span>
            </div>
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
              <Tooltip title="Streams play muted by default">
                <Button
                  icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                  aria-label={muted ? "Muted" : "Sound on"}
                  onClick={() => setMuted((m) => !m)}
                >
                  {muted ? "Muted" : "Sound on"}
                </Button>
              </Tooltip>
            </>
          )}
          <Button icon={<CameraOutlined />} loading={snapping} aria-label="Snapshot" onClick={() => void takeSnapshot()}>
            Snapshot
          </Button>
          {here && (
            <Button
              icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
              aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
              onClick={toggleFullscreen}
            >
              {fullscreen ? "Exit fullscreen" : "Fullscreen"}
            </Button>
          )}
        </Space>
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
          ...(c.owner ? [{ key: "owner", label: "Recorded by", children: c.owner }] : []),
          ...(ov?.active && ov.active !== c.owner ? [{ key: "active", label: "Active on", children: ov.active }] : []),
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

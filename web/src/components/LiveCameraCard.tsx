import { useCallback, useState } from "react";
import { Button, Card, Space, Tag, Tooltip } from "antd";
import {
  CameraOutlined,
  CaretRightOutlined,
  ExclamationCircleOutlined,
  ExpandOutlined,
  LoadingOutlined,
  MutedOutlined,
  PauseOutlined,
  ReloadOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import MsePlayer from "./MsePlayer";
import { rate as formatRate } from "../lib/format";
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
  expanded?: boolean;
  onExpand: (name: string) => void;
  onNotify: Notify;
};

// LiveCameraCard is one tile of the Live grid: the stream or the placeholder
// of a camera recorded elsewhere, with its state and quick actions over it.
export default function LiveCameraCard({ camera: c, expanded = false, onExpand, onNotify }: Props) {
  const [paused, setPaused] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [muted, setMuted] = useState(true);
  const [stream, setStream] = useState<StreamState>({ status: "connecting" });
  const [snapping, setSnapping] = useState(false);

  const here = c.running_here;
  const ov = c.overview;
  const runtimeState = c.runtime?.state;

  const onState = useCallback((status: string, detail?: string) => {
    setStream({ status: parseStreamStatus(status), detail });
  }, []);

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

  const fps = c.runtime?.fps ?? ov?.fps;
  const failed = here && (stream.status === "error" || (runtimeState === "error" && stream.status !== "live"));
  const badge = paused ? "paused" : failed ? "error" : stream.status;
  const busy = badge === "connecting" || badge === "reconnecting";
  const errorText = stream.detail || c.runtime?.last_error || "The stream is not available";
  const stateLabel = runtimeState ?? (badge === "live" ? "streaming" : badge);
  const dotTone = !here ? "off" : failed ? "bad" : badge === "live" ? "ok" : "wait";

  return (
    <Card
      className="camera-card live-camera-card"
      size="small"
      title={
        <Space size={6} className="live-card-title">
          <span className={`live-state-dot ${dotTone}`} />
          <span className="live-card-name">{c.name}</span>
        </Space>
      }
      extra={here ? <Tag color="green">here</Tag> : <Tag>on {c.owner || "another device"}</Tag>}
      styles={{ body: { padding: 0 } }}
    >
      {here ? (
        <div className="cam-media" onClick={() => onExpand(c.name)}>
          <MsePlayer camera={c.name} paused={paused || expanded} reloadKey={reloadKey} muted={muted} onState={onState} />

          <div className={`cam-overlay cam-overlay-${badge}`}>
            <span className={`dot ${badge === "live" ? "live" : badge}`} />
            {streamBadge[badge]}
          </div>

          <div className="cam-actions" onClick={(e) => e.stopPropagation()}>
            <Tooltip title={paused ? "Resume stream" : "Pause stream"}>
              <Button
                size="small"
                type="text"
                icon={paused ? <CaretRightOutlined /> : <PauseOutlined />}
                aria-label={paused ? `Resume ${c.name}` : `Pause ${c.name}`}
                onClick={() => setPaused((p) => !p)}
              />
            </Tooltip>
            <Tooltip title="Reload stream">
              <Button size="small" type="text" icon={<ReloadOutlined />} aria-label={`Reload ${c.name} stream`} onClick={retry} />
            </Tooltip>
            <Tooltip title="Download snapshot">
              <Button
                size="small"
                type="text"
                icon={<CameraOutlined />}
                loading={snapping}
                aria-label={`Snapshot ${c.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void takeSnapshot();
                }}
              />
            </Tooltip>
            <Tooltip title={muted ? "Unmute audio" : "Mute audio"}>
              <Button
                size="small"
                type="text"
                icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                aria-label={muted ? `Unmute ${c.name}` : `Mute ${c.name}`}
                onClick={() => setMuted((m) => !m)}
              />
            </Tooltip>
            <Tooltip title="Expand camera">
              <Button
                size="small"
                type="text"
                icon={<ExpandOutlined />}
                aria-label={`Expand ${c.name}`}
                onClick={() => onExpand(c.name)}
              />
            </Tooltip>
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
              <Button
                size="small"
                icon={<ReloadOutlined />}
                aria-label="Retry"
                onClick={(e) => {
                  e.stopPropagation();
                  retry();
                }}
              >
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

          <div className="cam-bottom">
            <span className="cam-chip">{stateLabel}</span>
            <span className="cam-chip">{fps != null ? `${fps.toFixed(1)} fps` : "– fps"}</span>
            <span className="cam-chip">{ov ? formatRate(ov.rate) : "–"}</span>
            {ov?.motion && (
              <span className="cam-chip cam-motion">
                <ThunderboltOutlined /> motion
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="cam-off-wrap">
          <div className="cam-off">
            <VideoCameraOutlined style={{ fontSize: 28, opacity: 0.7 }} />
            <strong>{c.name}</strong>
            <span>Recorded by {c.owner || "another device"}</span>
          </div>
          <div className="cam-bottom">
            <span className="cam-chip">{ov?.active ? `active on ${ov.active}` : "not on this node"}</span>
            {ov && <span className="cam-chip">{formatRate(ov.rate)}</span>}
            {ov?.motion && (
              <span className="cam-chip cam-motion">
                <ThunderboltOutlined /> motion
              </span>
            )}
            <span className="cam-chip cam-chip-action">
              <Tooltip title="Download snapshot">
                <Button
                  size="small"
                  type="text"
                  icon={<CameraOutlined />}
                  loading={snapping}
                  aria-label={`Snapshot ${c.name}`}
                  onClick={() => void takeSnapshot()}
                />
              </Tooltip>
            </span>
          </div>
        </div>
      )}
    </Card>
  );
}

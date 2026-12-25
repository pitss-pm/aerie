import { useCallback, useEffect, useRef, useState } from "react";
import OnvifTag from "./OnvifTag";
import HereTag from "./HereTag";
import PtzPad from "./PtzPad";
import SayPad from "./SayPad";
import TalkPad from "./TalkPad";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { Button, Card, Grid, Space, Tag, Tooltip } from "antd";
import {
  CameraOutlined,
  CaretRightOutlined,
  EllipsisOutlined,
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
import StillPreview from "./StillPreview";
import LiveStreamStats from "./LiveStreamStats";
import PersonCount from "./PersonCount";
import LiveContextMenu, { LiveMoreMenu } from "./LiveContextMenu";
import { useAutoLive } from "../hooks/useAutoLive";
import { useDocumentVisible, useInView } from "../hooks/useVisibility";
import { rate as formatRate } from "../lib/format";
import {
  downloadSnapshot,
  liveCameraHref,
  parseStreamStatus,
  playableHere,
  prettyCameraName,
  streamBadge,
  supportsAudio,
  tileState,
  whereActive,
  whereAssigned,
  type LiveCamera,
  type Notify,
  type StreamState,
  type StreamStats,
} from "../lib/live";

type Props = {
  camera: LiveCamera;
  expanded?: boolean;
  // autoLive is the page's auto-live toggle: when on, idle cameras show a
  // still and only open a stream while motion is detected (plus a grace time).
  autoLive?: boolean;
  // overviewReady is false until the first overview answer arrives, so idle
  // cameras do not briefly open a stream before their motion state is known.
  overviewReady?: boolean;
  onExpand: (name: string) => void;
  onNotify: Notify;
};

export const OFF_SCREEN_LINGER_MS = 10000;

// LiveCameraCard is one tile of the Live grid: the stream or the placeholder
// of a camera that is disabled, elsewhere or unassigned, with its state and
// quick actions over it.
export default function LiveCameraCard({ camera: c, expanded = false, autoLive = true, overviewReady = true, onExpand, onNotify }: Props) {
  const state = tileState(c);
  const here = playableHere(c);
  const ov = c.overview;
  const runtimeState = c.runtime?.state;
  const pretty = prettyCameraName(c.name);
  const activeNode = whereActive(c);
  const assignedNode = whereAssigned(c);
  // Only overview.active proves a recorder. The assignment (owner) is shown
  // as an assignment instead of claiming the camera is active there.
  const recorderLabel = activeNode ? `Recorded by ${activeNode}` : `Assigned to ${assignedNode}`;
  const elsewhereChip = activeNode ? `active on ${activeNode}` : `assigned to ${assignedNode}`;

  // On phones and tablets the actions are under the picture, so their pads open
  // downwards and leave the picture in view.
  const padPlacement = Grid.useBreakpoint().lg ? "top" : "bottom";

  const shellRef = useRef<HTMLDivElement>(null);
  const visible = useDocumentVisible();
  // A tile showing at all keeps its stream, and keeps it for a while after it
  // is scrolled away: reconnecting shows black.
  const inView = useInView(shellRef, 0, OFF_SCREEN_LINGER_MS);
  const active = visible && inView;

  const autoLiveWanted = useAutoLive(overviewReady ? ov?.motion : false, autoLive);
  const [manualLive, setManualLive] = useState(false);
  const liveWanted = state === "error" || autoLiveWanted || manualLive;
  const playerMounted = here && liveWanted && active;

  const [paused, setPaused] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [muted, setMuted] = useState(true);
  const [stream, setStream] = useState<StreamState>({ status: "connecting" });
  const [snapping, setSnapping] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState<StreamStats>();
  const [resolution, setResolution] = useState<{ width: number; height: number }>();
  const [menuOpen, setMenuOpen] = useState(false);

  // A different camera is a different tile: forget everything measured from
  // the previous stream.
  useEffect(() => {
    setResolution(undefined);
    setStats(undefined);
    setStream({ status: "connecting" });
    setManualLive(false);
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

  const takeSnapshot = useCallback(async () => {
    if (snapping) return;
    setSnapping(true);
    try {
      const name = await downloadSnapshot(c.name);
      onNotify("success", `Snapshot saved: ${name}`);
    } catch (e) {
      onNotify("error", (e as Error).message);
    } finally {
      setSnapping(false);
    }
  }, [c.name, onNotify, snapping]);

  const retry = useCallback(() => {
    setPaused(false);
    setReloadKey((k) => k + 1);
  }, []);

  const reloadFromMenu = useCallback(() => {
    setManualLive(true);
    retry();
  }, [retry]);

  const openInNewTab = () => {
    window.open(liveCameraHref(c.name), "_blank", "noopener,noreferrer");
  };

  const onMediaClick = (e: ReactMouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      e.preventDefault();
      openInNewTab();
      return;
    }
    onExpand(c.name);
  };
  const onMediaAux = (e: ReactMouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
      openInNewTab();
    }
  };
  const onMediaKey = (e: ReactKeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onExpand(c.name);
    }
  };

  const fps = c.runtime?.fps ?? ov?.fps;
  const failed = here && (stream.status === "error" || (runtimeState === "error" && stream.status !== "live"));
  const badge = paused ? "paused" : failed ? "error" : stream.status;
  const busy = badge === "connecting" || badge === "reconnecting";
  const errorText = stream.detail || c.runtime?.last_error || "The stream is not available";
  const stateLabel = runtimeState ?? (playerMounted ? (badge === "live" ? "streaming" : badge) : "still");
  const dotTone = !here || !playerMounted ? "off" : failed ? "bad" : badge === "live" ? "ok" : "wait";
  const mutedValue = hasAudio ? muted : true;

  const ratio = resolution ? resolution.width / resolution.height : 16 / 9;
  const aspectClass = ratio > 2 ? "aspect-wide" : ratio < 1 ? "aspect-tall" : "aspect-video";

  const statusLabel =
    state === "disabled"
      ? "Disabled in pool"
      : state === "unassigned"
        ? "Not assigned to a node"
        : state === "elsewhere"
          ? recorderLabel
          : playerMounted
            ? streamBadge[badge]
            : "Still image";

  const extra =
    state === "disabled" ? (
      <Tag>disabled</Tag>
    ) : state === "unassigned" ? (
      <Tag>unassigned</Tag>
    ) : state === "elsewhere" ? (
      <Tag>{activeNode ? `on ${activeNode}` : `assigned to ${assignedNode}`}</Tag>
    ) : (
      <HereTag />
    );

  const stop = (e: ReactMouseEvent) => e.stopPropagation();

  return (
    <div ref={shellRef} className="live-card-wrap">
      <Card
        className="camera-card live-camera-card"
        size="small"
        title={
          <Space size={6} className="live-card-title">
            <span className={`live-state-dot ${dotTone}`} aria-hidden="true" />
            <span className="live-card-name">{pretty}</span>
          </Space>
        }
        extra={
          <>
            <OnvifTag camera={c.name} />
            {extra}
          </>
        }
        styles={{ body: { padding: 0 } }}
      >
        <div className="live-card-media">
          <LiveContextMenu
            camera={c}
            here={here}
            showStats={showStats}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            onToggleStats={() => setShowStats((v) => !v)}
            onReload={reloadFromMenu}
            onSnapshot={() => void takeSnapshot()}
            onExpand={() => onExpand(c.name)}
          >
            {here ? (
              <div
                className={`cam-media ${aspectClass}`}
                role="button"
                tabIndex={0}
                aria-label={`Open ${pretty}`}
                data-live-mode={playerMounted ? "live" : "still"}
                onClick={onMediaClick}
                onAuxClick={onMediaAux}
                onKeyDown={onMediaKey}
              >
                {playerMounted ? (
                  <MsePlayer
                    camera={c.name}
                    paused={paused || expanded}
                    reloadKey={reloadKey}
                    muted={mutedValue}
                    label={`${pretty} live stream`}
                    onState={onState}
                    onResolution={setResolution}
                    onStats={setStats}
                    style={{ height: "100%" }}
                  />
                ) : (
                  <StillPreview camera={c.name} active={active} />
                )}

                {playerMounted && (
                  <>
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
                  </>
                )}

                <div
                  className="cam-actions"
                  onClick={stop}
                  onAuxClick={stop}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  {playerMounted && (
                    <>
                      <Tooltip title={paused ? "Resume stream" : "Pause stream"}>
                        <Button
                          size="small"
                          type="text"
                          className="cam-action-roomy"
                          icon={paused ? <CaretRightOutlined /> : <PauseOutlined />}
                          aria-label={paused ? `Resume ${pretty}` : `Pause ${pretty}`}
                          onClick={() => setPaused((p) => !p)}
                        />
                      </Tooltip>
                      <Tooltip title="Reload stream">
                        <Button
                          size="small"
                          type="text"
                          className="cam-action-extra"
                          icon={<ReloadOutlined />}
                          aria-label={`Reload ${pretty} stream`}
                          onClick={retry}
                        />
                      </Tooltip>
                    </>
                  )}
                  <Tooltip title="Download snapshot">
                    <Button
                      size="small"
                      type="text"
                      className="cam-action-roomy"
                      icon={<CameraOutlined />}
                      loading={snapping}
                      aria-label={`Snapshot ${pretty}`}
                      onClick={() => void takeSnapshot()}
                    />
                  </Tooltip>
                  <PtzPad camera={c.name} title={pretty} placement={padPlacement} />
                  <SayPad camera={c.name} title={pretty} placement={padPlacement} />
                  <TalkPad
                    camera={c.name}
                    title={pretty}
                    placement={padPlacement}
                    onCall={(on) => {
                      // A call plays the camera's sound, so its picture must be live.
                      if (on) setManualLive(true);
                      setMuted(!on);
                    }}
                  />
                  {playerMounted && hasAudio && (
                    <Tooltip title={muted ? "Unmute audio" : "Mute audio"}>
                      <Button
                        size="small"
                        type="text"
                        className="cam-action-roomy"
                        icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                        aria-label={muted ? `Unmute ${pretty}` : `Mute ${pretty}`}
                        onClick={() => setMuted((m) => !m)}
                      />
                    </Tooltip>
                  )}
                  <Tooltip title="Expand camera">
                    <Button
                      size="small"
                      type="text"
                      className="cam-action-extra"
                      icon={<ExpandOutlined />}
                      aria-label={`Expand ${pretty}`}
                      onClick={() => onExpand(c.name)}
                    />
                  </Tooltip>
                  <LiveMoreMenu
                    camera={c}
                    here={here}
                    showStats={showStats}
                    onToggleStats={() => setShowStats((v) => !v)}
                    onReload={reloadFromMenu}
                    onSnapshot={() => void takeSnapshot()}
                    onExpand={() => onExpand(c.name)}
                  >
                    <Tooltip title="More actions">
                      <Button
                        size="small"
                        type="text"
                        icon={<EllipsisOutlined />}
                        aria-label={`More actions for ${pretty}`}
                      />
                    </Tooltip>
                  </LiveMoreMenu>
                </div>

                {here && (
                  <div className="cam-bottom">
                    <span className="cam-chip">{stateLabel}</span>
                    <span className="cam-chip">{fps != null ? `${fps.toFixed(1)} fps` : "– fps"}</span>
                    {playerMounted && badge === "live" && stats && (
                      <span className="cam-chip" title="How far the picture is behind the newest video received">
                        lag {stats.latency.toFixed(1)} s
                      </span>
                    )}
                    <span className="cam-chip">{ov ? formatRate(ov.rate) : "–"}</span>
                    <PersonCount count={ov?.persons} />
                    {ov?.motion && (
                      <span className="cam-chip cam-motion">
                        <ThunderboltOutlined /> motion
                      </span>
                    )}
                  </div>
                )}

                {showStats && <LiveStreamStats stats={stats} variant="compact" />}
              </div>
            ) : (
              <div className="cam-off-wrap">
                <div
                  className={`cam-off ${aspectClass}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${pretty}`}
                  onClick={onMediaClick}
                  onAuxClick={onMediaAux}
                  onKeyDown={onMediaKey}
                >
                  <VideoCameraOutlined style={{ fontSize: 28, opacity: 0.7 }} aria-hidden="true" />
                  <strong>{pretty}</strong>
                  <span>
                    {state === "disabled"
                      ? "Disabled in pool"
                      : state === "unassigned"
                        ? "Not assigned to a node"
                        : recorderLabel}
                  </span>
                </div>
                <div className="cam-actions cam-actions-off" onClick={stop} onAuxClick={stop} onKeyDown={(e) => e.stopPropagation()}>
                  <LiveMoreMenu
                    camera={c}
                    here={here}
                    showStats={showStats}
                    onToggleStats={() => setShowStats((v) => !v)}
                    onReload={reloadFromMenu}
                    onSnapshot={() => void takeSnapshot()}
                    onExpand={() => onExpand(c.name)}
                  >
                    <Tooltip title="More actions">
                      <Button
                        size="small"
                        type="text"
                        icon={<EllipsisOutlined />}
                        aria-label={`More actions for ${pretty}`}
                      />
                    </Tooltip>
                  </LiveMoreMenu>
                </div>
                <div className="cam-bottom">
                  {state === "disabled" ? (
                    <span className="cam-chip">disabled</span>
                  ) : state === "unassigned" ? (
                    <span className="cam-chip">unassigned</span>
                  ) : (
                    <>
                      <span className="cam-chip">{elsewhereChip}</span>
                      {ov && <span className="cam-chip">{formatRate(ov.rate)}</span>}
                      <PersonCount count={ov?.persons} />
                      {ov?.motion && (
                        <span className="cam-chip cam-motion">
                          <ThunderboltOutlined /> motion
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </LiveContextMenu>
          <span className="sr-only" role="status" aria-live="polite">
            {pretty}: {statusLabel}
          </span>
        </div>
      </Card>
    </div>
  );
}

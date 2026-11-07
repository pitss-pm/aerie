// PlaybackPlayer plays a recorded clip through the HLS hook and gives it the
// controls of a recorder: play/pause, skip, speed, mute, deferred scrub,
// snapshot, clip download, reload, real fullscreen and replay/next at the end.
// It also maps playlist time to wall clock time so the page can show where
// playback is on the timeline, and wires the keyboard shortcuts.

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import { Alert, Button, Empty, Flex, Segmented, Space, Spin, Tooltip, Typography, theme } from "antd";
import {
  CameraOutlined,
  CompressOutlined,
  DownloadOutlined,
  ExpandOutlined,
  MutedOutlined,
  PauseCircleOutlined,
  PlayCircleFilled,
  PlayCircleOutlined,
  ReloadOutlined,
  SoundOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
} from "@ant-design/icons";
import { useHlsPlayer } from "../hooks/useHlsPlayer";
import { usePlaybackFullscreen } from "../hooks/usePlaybackFullscreen";
import { usePlaybackShortcuts } from "../hooks/usePlaybackShortcuts";
import { readDefaultPlaybackRate } from "../lib/uiPreferences";
import {
  clipFilename,
  clipUrl,
  downloadClip,
  downloadSnapshot,
  formatPlaybackTime,
  loadPlaybackMuted,
  PLAYBACK_RATE_KEY,
  nextRecording as nextRecordingAfter,
  playbackRates,
  playlistDuration,
  playlistTimeAtWallTime,
  rangeLabel,
  savePlaybackMuted,
  savePlaybackRate,
  snapshotFilename,
  snapshotUrl,
  timeOf,
  wallTimeAtPlaylistTime,
  type PlaybackClock,
  type PlaybackRange,
  type Recording,
} from "../lib/playback";

export type PlaybackPlayerHandle = {
  /** seekToWall moves playback to a wall clock time inside the loaded clip. */
  seekToWall: (wall: number) => boolean;
};

type Props = {
  ref?: Ref<PlaybackPlayerHandle>;
  camera: string;
  clip: PlaybackRange | null;
  playlist: string | null;
  recordings?: Recording[];
  clock?: PlaybackClock;
  /** Next recording after the clip, found by the page (it may be on the next day). undefined while checking, null when none. */
  nextAfter?: Recording | null;
  nextChecked?: boolean;
  /** Wall clock time the page's timeline handlebar is scrubbing to, if any. */
  scrubTarget?: number | null;
  onTime?: (wall: number) => void;
  onPlayNext?: (r: Recording) => void;
  onPlaybackChange?: (state: { playing: boolean; ended: boolean }) => void;
};

const SKIP_SECONDS = 10;

// A valid rate saved by this player wins; otherwise the browser default from
// the Settings UI preferences applies, clamped to what this browser supports
// (Safari cannot play rates above 2x, and an unreadable saved rate falls
// through to the Settings default instead of forcing 1x).
function initialPlaybackRate(): number {
  const supported = playbackRates();
  try {
    const raw = localStorage.getItem(PLAYBACK_RATE_KEY);
    if (raw !== null) {
      const rate = Number(raw);
      if (supported.includes(rate)) return rate;
    }
  } catch {
    // storage unavailable
  }
  const fallback = readDefaultPlaybackRate();
  if (supported.includes(fallback)) return fallback;
  return fallback > 2 && supported.includes(2) ? 2 : 1;
}
const SMALL_SKIP_SECONDS = 1;

export default function PlaybackPlayer({
  ref,
  camera,
  clip,
  playlist,
  recordings,
  clock,
  nextAfter,
  nextChecked,
  scrubTarget,
  onTime,
  onPlayNext,
  onPlaybackChange,
}: Props) {
  const { token } = theme.useToken();
  const player = useHlsPlayer(playlist);
  const videoRef = player.videoRef;
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(initialPlaybackRate);
  const [muted, setMuted] = useState(() => loadPlaybackMuted());
  const [snapshot, setSnapshot] = useState<{ loading: boolean; saved?: boolean; error?: string }>({ loading: false });
  const [download, setDownload] = useState<{ loading: boolean; error?: string }>({ loading: false });
  const pendingSeek = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const expandRef = useRef<HTMLButtonElement | null>(null);
  const fullscreen = usePlaybackFullscreen(rootRef, { dialogRef: rootRef, returnFocusRef: expandRef });
  const expanded = fullscreen.expanded;
  const clipKey = clip ? `${clip.from}-${clip.to}` : "";
  const speedOptions = useMemo(() => playbackRates().map((r) => ({ label: `${r}×`, value: String(r) })), []);

  // Scrubber drag state: while dragging only the target time moves; the video
  // is seeked once, on release.
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState(0);
  const draggingRef = useRef(false);
  const dragValueRef = useRef(0);
  const resumeAfterScrub = useRef(false);
  const resumeAfterExternal = useRef(false);
  const prevExternalScrub = useRef(false);

  // A new clip starts from the beginning, stopped until the stream is ready.
  useEffect(() => {
    setCurrent(0);
    setDuration(0);
    setEnded(false);
    setPlaying(false);
    setSnapshot({ loading: false });
    setDownload({ loading: false });
    pendingSeek.current = null;
    draggingRef.current = false;
    setDragging(false);
    resumeAfterScrub.current = false;
  }, [clipKey, playlist]);

  const applySettings = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = rate;
    v.muted = muted;
  }, [rate, muted, videoRef]);

  // The player's settings follow the video element, also after a reload.
  useEffect(() => {
    applySettings();
  }, [applySettings, playlist, player.turn, player.state]);

  const expected = useMemo(() => playlistDuration(recordings, clip), [recordings, clip]);
  const total = Number.isFinite(duration) && duration > 0 ? duration : expected;
  const max = Math.max(total, 0.1);
  const hasVideo = !!playlist;

  const computedNext = clip ? nextRecordingAfter(recordings ?? [], clip.to) : undefined;
  const next = nextChecked === false ? undefined : nextAfter !== undefined ? nextAfter : computedNext;
  const checkingNext = nextChecked === false;

  useEffect(() => {
    onPlaybackChange?.({ playing, ended });
  }, [playing, ended, onPlaybackChange]);

  // Pause while the page's timeline handlebar is scrubbing; the page seeks and
  // plays on release (seekToWall), or playback resumes if the drag is cancelled.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const active = scrubTarget != null;
    if (active && !prevExternalScrub.current) {
      resumeAfterExternal.current = playing;
      if (playing) v.pause();
    } else if (!active && prevExternalScrub.current) {
      if (resumeAfterExternal.current && v.paused && !ended) v.play().catch(() => {});
      resumeAfterExternal.current = false;
    }
    prevExternalScrub.current = active;
  }, [scrubTarget, playing, ended, videoRef]);

  const applyPending = useCallback(() => {
    const v = videoRef.current;
    if (!v || pendingSeek.current == null) return;
    const t = pendingSeek.current;
    pendingSeek.current = null;
    try {
      v.currentTime = t;
    } catch {
      // not seekable yet
    }
    v.play().catch(() => {});
  }, [videoRef]);

  useImperativeHandle(
    ref,
    () => ({
      seekToWall(wall: number) {
        if (!clip) return false;
        const t = playlistTimeAtWallTime(recordings, clip, wall);
        if (t == null) return false;
        const v = videoRef.current;
        setEnded(false);
        setCurrent(t);
        setPlaying(true);
        if (v && v.readyState >= 1) {
          try {
            v.currentTime = t;
          } catch {
            // not seekable yet
          }
          v.play().catch(() => {});
        } else {
          pendingSeek.current = t;
        }
        return true;
      },
    }),
    [clip, recordings, videoRef],
  );

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !clip) return;
    const t = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    setCurrent(t);
    onTime?.(Math.round(wallTimeAtPlaylistTime(recordings, clip, t)));
  };

  const onLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
    applySettings();
    applyPending();
  };

  const onDurationChange = () => {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
  };

  const onPlay = () => {
    setPlaying(true);
    setEnded(false);
  };

  const onPause = () => {
    const v = videoRef.current;
    if (v && !v.ended) setPlaying(false);
  };

  const onEnded = () => {
    setEnded(true);
    setPlaying(false);
    if (clip) {
      const at = total || expected;
      setCurrent(at);
      onTime?.(Math.round(wallTimeAtPlaylistTime(recordings, clip, at)));
    }
  };

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !playlist) return;
    if (ended) {
      setEnded(false);
      setCurrent(0);
      try {
        v.currentTime = 0;
      } catch {
        // not seekable yet
      }
      v.play().catch(() => {});
      setPlaying(true);
      return;
    }
    if (playing) {
      v.pause();
      setPlaying(false);
    } else {
      v.play().catch(() => {});
      setPlaying(true);
    }
  }, [ended, playing, playlist, videoRef]);

  const reportWall = (t: number) => {
    if (!clip) return;
    onTime?.(Math.round(wallTimeAtPlaylistTime(recordings, clip, t)));
  };

  const seekTo = useCallback(
    (t: number, play: boolean) => {
      const clamped = Math.max(0, Math.min(total, t));
      setCurrent(clamped);
      setEnded(false);
      const v = videoRef.current;
      if (v) {
        try {
          v.currentTime = clamped;
        } catch {
          // not seekable yet
        }
        if (play) {
          v.play().catch(() => {});
          setPlaying(true);
        }
      }
      reportWall(clamped);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [total, recordings, clip, videoRef],
  );

  const skip = useCallback(
    (delta: number) => {
      if (!playlist) return;
      const wasEnded = ended;
      const nextTime = Math.max(0, Math.min(total, current + delta));
      setCurrent(nextTime);
      setEnded(false);
      const v = videoRef.current;
      if (v) {
        try {
          v.currentTime = nextTime;
        } catch {
          // not seekable yet
        }
        if (wasEnded && nextTime < total) {
          v.play().catch(() => {});
          setPlaying(true);
        }
      }
      reportWall(nextTime);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [playlist, ended, total, current, videoRef],
  );

  const changeRate = (value: string) => {
    const r = Number(value);
    setRate(r);
    savePlaybackRate(r);
    const v = videoRef.current;
    if (v) v.playbackRate = r;
  };

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    savePlaybackMuted(nextMuted);
    const v = videoRef.current;
    if (v) v.muted = nextMuted;
  }, [muted, videoRef]);

  const toggleFullscreen = useCallback(() => {
    if (!hasVideo && !expanded) return;
    fullscreen.toggle();
  }, [fullscreen, hasVideo, expanded]);

  const exitFullscreen = useCallback(() => {
    if (expanded) fullscreen.exit();
  }, [fullscreen, expanded]);

  usePlaybackShortcuts({
    enabled: hasVideo,
    onTogglePlay: hasVideo ? togglePlay : undefined,
    onSeek: hasVideo ? skip : undefined,
    onToggleMute: hasVideo ? toggleMute : undefined,
    onToggleFullscreen: hasVideo || expanded ? toggleFullscreen : undefined,
    onEscape: expanded ? exitFullscreen : undefined,
  });

  const beginScrub = () => {
    if (!hasVideo) return;
    const v = videoRef.current;
    resumeAfterScrub.current = playing;
    dragValueRef.current = current;
    setDragValue(current);
    draggingRef.current = true;
    setDragging(true);
    if (v && playing) v.pause();
  };

  const updateScrub = (value: number) => {
    const clamped = Math.max(0, Math.min(total, value));
    dragValueRef.current = clamped;
    setDragValue(clamped);
  };

  const commitScrub = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    const resume = resumeAfterScrub.current;
    resumeAfterScrub.current = false;
    seekTo(dragValueRef.current, resume);
  };

  const saveSnapshot = async () => {
    if (!clip) return;
    const wall = wallTimeAtPlaylistTime(recordings, clip, current);
    setSnapshot({ loading: true });
    try {
      await downloadSnapshot(snapshotUrl(camera, wall), snapshotFilename(camera, wall));
      setSnapshot({ loading: false, saved: true });
    } catch (e) {
      setSnapshot({ loading: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const saveClip = async () => {
    if (!clip) return;
    setDownload({ loading: true });
    try {
      await downloadClip(clipUrl(camera, clip), clipFilename(camera, clip.from));
      setDownload({ loading: false });
    } catch (e) {
      setDownload({ loading: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const retry = () => {
    setEnded(false);
    setPlaying(false);
    setCurrent(0);
    pendingSeek.current = null;
    player.reload();
  };

  const scrubbing = dragging || scrubTarget != null;
  const scrubWall = dragging
    ? clip
      ? wallTimeAtPlaylistTime(recordings, clip, dragValue)
      : null
    : scrubTarget != null
      ? scrubTarget
      : null;
  const wallNow = scrubbing && scrubWall != null
    ? scrubWall
    : clip
      ? wallTimeAtPlaylistTime(recordings, clip, Math.min(current, total || current))
      : null;
  const shownPosition = dragging ? dragValue : current;
  const expandedStyle: CSSProperties = expanded
    ? {
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: token.colorBgContainer,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        overflow: "auto",
      }
    : {};

  return (
    <div
      ref={rootRef}
      style={expandedStyle}
      data-expanded={expanded ? "true" : undefined}
      data-playback-player={expanded ? "true" : undefined}
      data-browser-fullscreen={fullscreen.browserFullscreen ? "true" : undefined}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded ? "true" : undefined}
      aria-label={expanded ? "Fullscreen player" : undefined}
      tabIndex={expanded ? -1 : undefined}
    >
      {expanded && (
        <Flex justify="space-between" align="center" gap={8}>
          <Typography.Text strong>
            {clip ? `${camera} · ${rangeLabel(clip.from, clip.to, clock)}` : "Player"}
          </Typography.Text>
          <Button size="small" icon={<CompressOutlined />} onClick={exitFullscreen}>
            Exit fullscreen
          </Button>
        </Flex>
      )}

      {player.error && (
        <Alert
          type="error"
          showIcon
          title="The recording cannot be played"
          description={player.error}
          action={
            <Button size="small" onClick={retry}>
              Try again
            </Button>
          }
          style={{ marginBottom: 12 }}
        />
      )}

      <div
        style={{
          position: "relative",
          borderRadius: 8,
          overflow: "hidden",
          background: "#000",
          flex: expanded ? "1 1 auto" : undefined,
          minHeight: expanded ? 0 : undefined,
        }}
      >
        <video
          ref={videoRef}
          aria-label="Recorded video"
          playsInline
          preload="auto"
          onClick={togglePlay}
          onTimeUpdate={onTimeUpdate}
          onLoadedMetadata={onLoadedMetadata}
          onLoadedData={applySettings}
          onCanPlay={applyPending}
          onDurationChange={onDurationChange}
          onPlay={onPlay}
          onPause={onPause}
          onEnded={onEnded}
          style={{
            width: "100%",
            aspectRatio: expanded ? undefined : "16/9",
            height: expanded ? "100%" : undefined,
            maxHeight: expanded ? "calc(100vh - 190px)" : undefined,
            objectFit: "contain",
            background: "#000",
            display: "block",
            cursor: hasVideo ? "pointer" : "default",
          }}
        />

        {!playlist && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: token.colorBgContainer,
              opacity: 0.94,
            }}
          >
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Pick a recording or a range to watch." />
          </div>
        )}

        {playlist && player.state === "loading" && (
          <div
            role="status"
            aria-label="Loading recording"
            style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}
          >
            <Spin size="large" />
          </div>
        )}

        {playlist && player.state === "ready" && player.buffering && !scrubbing && (
          <div
            role="status"
            aria-label="Buffering"
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: "rgba(0,0,0,0.35)",
              pointerEvents: "none",
            }}
          >
            <Space direction="vertical" align="center" size={6}>
              <Spin />
              <Typography.Text style={{ color: "#fff", fontSize: 12 }}>Buffering…</Typography.Text>
            </Space>
          </div>
        )}

        {hasVideo && scrubbing && scrubWall != null && (
          <div
            role="status"
            data-testid="scrub-overlay"
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: "rgba(0,0,0,0.6)",
              pointerEvents: "none",
            }}
          >
            <Space direction="vertical" align="center" size={2}>
              <Typography.Text
                style={{ color: "#fff", fontSize: 28, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}
              >
                {timeOf(scrubWall, clock)}
              </Typography.Text>
              <Typography.Text style={{ color: "rgba(255,255,255,0.8)", fontSize: 12 }}>
                Release to seek
              </Typography.Text>
            </Space>
          </div>
        )}

        {playlist && player.state === "ready" && !playing && !ended && !scrubbing && (
          <button
            type="button"
            aria-label="Play recording"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              transform: "translate(-50%, -50%)",
              border: 0,
              background: "rgba(0,0,0,0.45)",
              color: "#fff",
              borderRadius: "50%",
              width: 64,
              height: 64,
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
              fontSize: 32,
            }}
          >
            <PlayCircleFilled />
          </button>
        )}

        {playlist && ended && (
          <div
            role="status"
            style={{
              position: "absolute",
              inset: 0,
              display: "grid",
              placeItems: "center",
              background: "rgba(0,0,0,0.55)",
              padding: 12,
            }}
          >
            <Space direction="vertical" align="center" size={8}>
              <Typography.Text strong style={{ color: "#fff" }}>
                Recording ended
              </Typography.Text>
              <Space wrap>
                <Button type="primary" icon={<PlayCircleOutlined />} onClick={togglePlay}>
                  Replay
                </Button>
                {next && onPlayNext && <Button onClick={() => onPlayNext(next)}>Next recording</Button>}
              </Space>
              {!next && (
                <Typography.Text style={{ color: "rgba(255,255,255,0.85)", fontSize: 12 }}>
                  {checkingNext ? "Checking for later recordings…" : "No later recordings."}
                </Typography.Text>
              )}
            </Space>
          </div>
        )}
      </div>

      <Flex vertical gap={8} style={{ marginTop: 10 }}>
        <Flex align="center" gap={8}>
          <Typography.Text
            aria-label="Playback time"
            style={{ fontVariantNumeric: "tabular-nums", fontSize: 12, whiteSpace: "nowrap" }}
          >
            {`${formatPlaybackTime(shownPosition)} / ${formatPlaybackTime(total)}`}
          </Typography.Text>
          <input
            type="range"
            aria-label="Seek within the recording"
            min={0}
            max={max}
            step={0.1}
            value={Math.min(shownPosition, max)}
            disabled={!hasVideo}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (draggingRef.current) updateScrub(value);
              else seekTo(value, false);
            }}
            onPointerDown={beginScrub}
            onMouseDown={beginScrub}
            onTouchStart={beginScrub}
            onPointerUp={commitScrub}
            onMouseUp={commitScrub}
            onTouchEnd={commitScrub}
            onKeyUp={commitScrub}
            onBlur={commitScrub}
            style={{ flex: 1, minWidth: 60, accentColor: token.colorPrimary, cursor: hasVideo ? "pointer" : "default" }}
          />
          <Tooltip title="Wall clock time">
            <Typography.Text
              type="secondary"
              style={{ fontVariantNumeric: "tabular-nums", fontSize: 12, whiteSpace: "nowrap" }}
            >
              {wallNow != null ? timeOf(wallNow, clock) : "--:--:--"}
            </Typography.Text>
          </Tooltip>
        </Flex>

        <Flex align="center" justify="space-between" gap={8} wrap>
          <Space size={4} wrap>
            <Tooltip title={playing ? "Pause (Space)" : "Play (Space)"}>
              <Button
                type="primary"
                shape="circle"
                icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                aria-label={playing ? "Pause" : "Play"}
                aria-keyshortcuts="Space"
                onClick={togglePlay}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={`Back ${SKIP_SECONDS} seconds (←)`}>
              <Button
                shape="circle"
                icon={<StepBackwardOutlined />}
                aria-label={`Skip back ${SKIP_SECONDS} seconds`}
                aria-keyshortcuts="ArrowLeft"
                onClick={() => skip(-SKIP_SECONDS)}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={`Forward ${SKIP_SECONDS} seconds (→)`}>
              <Button
                shape="circle"
                icon={<StepForwardOutlined />}
                aria-label={`Skip forward ${SKIP_SECONDS} seconds`}
                aria-keyshortcuts="ArrowRight"
                onClick={() => skip(SKIP_SECONDS)}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={`Back ${SMALL_SKIP_SECONDS} second (↓)`}>
              <Button
                shape="circle"
                icon={<StepBackwardOutlined />}
                aria-label={`Skip back ${SMALL_SKIP_SECONDS} second`}
                aria-keyshortcuts="ArrowDown"
                onClick={() => skip(-SMALL_SKIP_SECONDS)}
                disabled={!hasVideo}
                style={{ fontSize: 12 }}
              />
            </Tooltip>
            <Tooltip title={`Forward ${SMALL_SKIP_SECONDS} second (↑)`}>
              <Button
                shape="circle"
                icon={<StepForwardOutlined />}
                aria-label={`Skip forward ${SMALL_SKIP_SECONDS} second`}
                aria-keyshortcuts="ArrowUp"
                onClick={() => skip(SMALL_SKIP_SECONDS)}
                disabled={!hasVideo}
                style={{ fontSize: 12 }}
              />
            </Tooltip>
            <Tooltip title={muted ? "Unmute (M)" : "Mute (M)"}>
              <Button
                shape="circle"
                icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                aria-label={muted ? "Unmute" : "Mute"}
                aria-keyshortcuts="M"
                onClick={toggleMute}
                disabled={!hasVideo}
              />
            </Tooltip>
          </Space>

          <Space size={4} wrap>
            <Segmented
              size="small"
              aria-label="Playback speed"
              value={String(rate)}
              onChange={(v) => changeRate(String(v))}
              options={speedOptions}
              disabled={!hasVideo}
            />
            <Tooltip title="Save snapshot">
              <Button
                shape="circle"
                icon={<CameraOutlined />}
                aria-label="Save snapshot"
                onClick={saveSnapshot}
                loading={snapshot.loading}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title="Download clip (MP4)">
              <Button
                shape="circle"
                icon={<DownloadOutlined />}
                aria-label="Download clip"
                onClick={saveClip}
                loading={download.loading}
                disabled={!hasVideo || !clip}
              />
            </Tooltip>
            <Tooltip title="Reload the recording">
              <Button
                shape="circle"
                icon={<ReloadOutlined />}
                aria-label="Reload the recording"
                onClick={retry}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={expanded ? "Collapse player (F)" : "Expand player (F)"}>
              <Button
                ref={expandRef}
                shape="circle"
                icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
                aria-label={expanded ? "Collapse player" : "Expand player"}
                aria-keyshortcuts="F"
                aria-expanded={expanded}
                onClick={toggleFullscreen}
                disabled={!hasVideo && !expanded}
              />
            </Tooltip>
          </Space>
        </Flex>

        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          Space play/pause · ←/→ 10s · ↑/↓ 1s · M mute · F fullscreen
        </Typography.Text>

        {snapshot.error && (
          <Alert
            type="error"
            showIcon
            title="The snapshot could not be saved"
            description={snapshot.error}
            closable
            onClose={() => setSnapshot({ loading: false })}
          />
        )}
        {snapshot.saved && (
          <Typography.Text type="success" style={{ fontSize: 12 }}>
            Snapshot saved.
          </Typography.Text>
        )}
        {download.error && (
          <Alert
            type="error"
            showIcon
            title="The clip could not be downloaded"
            description={download.error}
            closable
            onClose={() => setDownload({ loading: false })}
          />
        )}
      </Flex>
    </div>
  );
}

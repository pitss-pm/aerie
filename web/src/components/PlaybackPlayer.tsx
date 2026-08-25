// PlaybackPlayer plays a recorded clip through the HLS hook and gives it the
// controls of a recorder: play/pause, skip, speed, mute, seek, snapshot,
// reload, expand and replay at the end. It also maps playlist time to wall
// clock time so the page can show where playback is on the timeline.

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { CSSProperties, Ref } from "react";
import { Alert, Button, Empty, Flex, Segmented, Space, Spin, Tooltip, Typography, theme } from "antd";
import {
  CameraOutlined,
  CompressOutlined,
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
import { readDefaultPlaybackRate } from "../lib/uiPreferences";
import {
  downloadSnapshot,
  formatPlaybackTime,
  nextRecording,
  playlistDuration,
  playlistTimeAtWallTime,
  rangeLabel,
  snapshotFilename,
  snapshotUrl,
  timeOf,
  wallTimeAtPlaylistTime,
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
  onTime?: (wall: number) => void;
  onPlayNext?: (r: Recording) => void;
};

const SKIP_SECONDS = 10;
const SPEED_OPTIONS = [
  { label: "0.5×", value: "0.5" },
  { label: "1×", value: "1" },
  { label: "2×", value: "2" },
  { label: "4×", value: "4" },
  { label: "8×", value: "8" },
  { label: "16×", value: "16" },
];

export default function PlaybackPlayer({ ref, camera, clip, playlist, recordings, onTime, onPlayNext }: Props) {
  const { token } = theme.useToken();
  const player = useHlsPlayer(playlist);
  const videoRef = player.videoRef;
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(readDefaultPlaybackRate);
  const [muted, setMuted] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<{ loading: boolean; saved?: boolean; error?: string }>({ loading: false });
  const pendingSeek = useRef<number | null>(null);
  const clipKey = clip ? `${clip.from}-${clip.to}` : "";

  // A new clip starts from the beginning, stopped until the stream is ready.
  useEffect(() => {
    setCurrent(0);
    setDuration(0);
    setEnded(false);
    setPlaying(false);
    setSnapshot({ loading: false });
    pendingSeek.current = null;
  }, [clipKey, playlist]);

  // The player's settings follow the video element, also after a reload.
  useEffect(() => {
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
  }, [rate, playlist, videoRef]);
  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted, playlist, videoRef]);

  // Escape leaves the expanded player.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const expected = useMemo(() => playlistDuration(recordings, clip), [recordings, clip]);
  const total = Number.isFinite(duration) && duration > 0 ? duration : expected;
  const max = Math.max(total, 0.1);
  const next = clip ? nextRecording(recordings ?? [], clip.to) : undefined;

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

  const seekTo = (t: number, play: boolean) => {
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
  };

  const skip = (delta: number) => {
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
  };

  const changeRate = (value: string) => {
    const r = Number(value);
    setRate(r);
    const v = videoRef.current;
    if (v) v.playbackRate = r;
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

  const retry = () => {
    setEnded(false);
    setPlaying(false);
    setCurrent(0);
    pendingSeek.current = null;
    player.reload();
  };

  const wallNow = clip ? wallTimeAtPlaylistTime(recordings, clip, Math.min(current, total || current)) : null;
  const hasVideo = !!playlist;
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
    <div style={expandedStyle} data-expanded={expanded ? "true" : undefined}>
      {expanded && (
        <Flex justify="space-between" align="center" gap={8}>
          <Typography.Text strong>
            {clip ? `${camera} · ${rangeLabel(clip.from, clip.to)}` : "Player"}
          </Typography.Text>
          <Button size="small" icon={<CompressOutlined />} onClick={() => setExpanded(false)}>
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
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
            <Spin size="large" />
          </div>
        )}

        {playlist && player.state === "ready" && !playing && !ended && (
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
            {`${formatPlaybackTime(current)} / ${formatPlaybackTime(total)}`}
          </Typography.Text>
          <input
            type="range"
            aria-label="Seek within the recording"
            min={0}
            max={max}
            step={0.1}
            value={Math.min(current, max)}
            disabled={!hasVideo}
            onChange={(e) => seekTo(Number(e.target.value), false)}
            style={{ flex: 1, minWidth: 60, accentColor: token.colorPrimary, cursor: hasVideo ? "pointer" : "default" }}
          />
          <Tooltip title="Wall clock time">
            <Typography.Text
              type="secondary"
              style={{ fontVariantNumeric: "tabular-nums", fontSize: 12, whiteSpace: "nowrap" }}
            >
              {wallNow != null ? timeOf(wallNow) : "--:--:--"}
            </Typography.Text>
          </Tooltip>
        </Flex>

        <Flex align="center" justify="space-between" gap={8} wrap>
          <Space size={4} wrap>
            <Tooltip title={playing ? "Pause" : "Play"}>
              <Button
                type="primary"
                shape="circle"
                icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                aria-label={playing ? "Pause" : "Play"}
                onClick={togglePlay}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={`Back ${SKIP_SECONDS} seconds`}>
              <Button
                shape="circle"
                icon={<StepBackwardOutlined />}
                aria-label={`Skip back ${SKIP_SECONDS} seconds`}
                onClick={() => skip(-SKIP_SECONDS)}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={`Forward ${SKIP_SECONDS} seconds`}>
              <Button
                shape="circle"
                icon={<StepForwardOutlined />}
                aria-label={`Skip forward ${SKIP_SECONDS} seconds`}
                onClick={() => skip(SKIP_SECONDS)}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={muted ? "Unmute" : "Mute"}>
              <Button
                shape="circle"
                icon={muted ? <MutedOutlined /> : <SoundOutlined />}
                aria-label={muted ? "Unmute" : "Mute"}
                onClick={() => setMuted((m) => !m)}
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
              options={SPEED_OPTIONS}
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
            <Tooltip title="Reload the recording">
              <Button
                shape="circle"
                icon={<ReloadOutlined />}
                aria-label="Reload the recording"
                onClick={retry}
                disabled={!hasVideo}
              />
            </Tooltip>
            <Tooltip title={expanded ? "Collapse player" : "Expand player"}>
              <Button
                shape="circle"
                icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
                aria-label={expanded ? "Collapse player" : "Expand player"}
                onClick={() => setExpanded((e) => !e)}
                disabled={!hasVideo && !expanded}
              />
            </Tooltip>
          </Space>
        </Flex>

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
      </Flex>
    </div>
  );
}

// MotionReview is the Review page's Motion mode: per-camera preview tiles
// around the current playhead, a seekable motion timeline shared with the
// Events view, motion-only filtering, playback controls with 4x/8x/12x/16x
// speeds and next/previous motion jumps. Previews come from the node's
// /api/preview endpoint; when it has no recordings for a camera and segment
// the tile honestly says "No Preview Found".

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Col,
  Empty,
  Flex,
  Row,
  Segmented,
  Skeleton,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
} from "@ant-design/icons";
import { api } from "../../api";
import { usePolling } from "../../hooks/usePolling";
import { useHlsPlayer } from "../../hooks/useHlsPlayer";
import type { Event } from "../../types";
import {
  BIN_SECONDS,
  MOTION_SEGMENT_SECONDS,
  MOTION_TILE_SCALE,
  binCameras,
  formatTimestamp,
  hourMinute,
  motionCamerasBetween,
  motionSegmentAt,
  nextMotionTime,
  prevMotionTime,
  queryString,
} from "../../lib/review";
import type { MotionBin, TimeConfig } from "../../lib/review";
import Timeline from "../timeline/Timeline";

type PreviewEntry = { camera?: string; src: string; type?: string; start?: number; end?: number };

type Props = {
  from: number;
  before: number;
  cameras: string[];
  allCameras: string[];
  motionBins: MotionBin[];
  events: Event[];
  timeConfig: TimeConfig;
  refreshMs?: number;
  resetKey?: string;
  onOpenEvent: (event: Event) => void;
  onOpenPlayback: (camera: string, time: number) => void;
};

function PreviewVideo({ camera, src }: { camera: string; src: string }) {
  const player = useHlsPlayer(src);
  return (
    <>
      <video
        ref={player.videoRef}
        muted
        playsInline
        aria-label={`Preview of ${camera}`}
        className="review-motion-video"
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", background: "#000" }}
      />
      {player.state === "loading" && (
        <div className="review-motion-overlay" role="status" aria-label={`Loading preview of ${camera}`}>
          <Spin size="small" />
        </div>
      )}
      {player.state === "error" && (
        <div className="review-motion-overlay review-motion-overlay--message" role="status">
          <Typography.Text type="secondary">Preview cannot be played.</Typography.Text>
          <Button size="small" onClick={player.reload}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}

function PreviewTile({
  camera,
  at,
  from,
  before,
  timeConfig,
  hasMotion,
  onOpenPlayback,
}: {
  camera: string;
  at: number;
  from: number;
  before: number;
  timeConfig: TimeConfig;
  hasMotion: boolean;
  onOpenPlayback: (camera: string, time: number) => void;
}) {
  const { token } = theme.useToken();
  const segment = motionSegmentAt(at, from, before, MOTION_SEGMENT_SECONDS);
  const [state, setState] = useState<{ status: "loading" | "ready" | "empty" | "error"; src?: string; message?: string }>({
    status: "loading",
  });
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let here = true;
    setState({ status: "loading" });
    const url = `/api/preview/${encodeURIComponent(camera)}/start/${segment.start}/end/${segment.end}`;
    api<PreviewEntry[]>(url)
      .then((list) => {
        if (!here) return;
        const entry = Array.isArray(list) ? (list.find((p) => p.camera === camera) ?? list[0]) : undefined;
        if (entry?.src) setState({ status: "ready", src: entry.src });
        else setState({ status: "empty" });
      })
      .catch((e: Error) => {
        if (!here) return;
        const message = e.message || "";
        if (/no preview|not found|404/i.test(message)) setState({ status: "empty" });
        else setState({ status: "error", message });
      });
    return () => {
      here = false;
    };
  }, [camera, segment.start, segment.end, turn]);

  const timeLabel = hourMinute(segment.start, timeConfig);
  return (
    <div
      className="review-motion-tile"
      data-camera={camera}
      data-has-motion={hasMotion ? "true" : "false"}
      data-preview={state.status}
      style={{
        position: "relative",
        borderRadius: token.borderRadiusLG,
        overflow: "hidden",
        border: `1px solid ${hasMotion ? token.colorPrimary : token.colorBorderSecondary}`,
        background: "#000",
        color: "#fff",
      }}
    >
      <div style={{ position: "relative", aspectRatio: "16/9" }}>
        {state.status === "ready" && state.src ? (
          <PreviewVideo key={`${camera}-${segment.start}-${state.src}`} camera={camera} src={state.src} />
        ) : state.status === "loading" ? (
          <div className="review-motion-placeholder" role="status">
            <Spin size="small" />
            <Typography.Text style={{ color: "#fff", fontSize: 12 }}>Loading preview…</Typography.Text>
          </div>
        ) : state.status === "empty" ? (
          <div className="review-motion-placeholder">
            <Typography.Text style={{ color: "#fff" }}>No Preview Found</Typography.Text>
            <Typography.Text style={{ color: "rgba(255,255,255,0.65)", fontSize: 12 }}>
              No recording for {camera} at {timeLabel}.
            </Typography.Text>
          </div>
        ) : (
          <div className="review-motion-placeholder">
            <Typography.Text style={{ color: "#fff" }}>Preview cannot be loaded</Typography.Text>
            <Typography.Text style={{ color: "rgba(255,255,255,0.65)", fontSize: 12 }}>{state.message}</Typography.Text>
            <Button size="small" onClick={() => setTurn((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}
        <div className="review-motion-tile-top">
          <Tag color={hasMotion ? "processing" : undefined} style={{ marginInlineEnd: 0 }}>
            {camera}
          </Tag>
          <Tag style={{ marginInlineEnd: 0 }}>{timeLabel}</Tag>
          {hasMotion && (
            <Tag color="orange" style={{ marginInlineEnd: 0 }}>
              motion
            </Tag>
          )}
        </div>
        <button
          type="button"
          className="review-motion-open"
          aria-label={`Open ${camera} in playback at ${timeLabel}`}
          onClick={() => onOpenPlayback(camera, segment.start)}
        >
          <PlayCircleOutlined /> Open in playback
        </button>
      </div>
    </div>
  );
}

export default function MotionReview({
  from,
  before,
  cameras,
  allCameras,
  motionBins,
  events,
  timeConfig,
  refreshMs = 0,
  resetKey,
  onOpenEvent,
  onOpenPlayback,
}: Props) {
  const cameraList = useMemo(() => (cameras.length > 0 ? cameras : allCameras), [cameras, allCameras]);
  const camsParam = cameraList.join(",");
  const dataKey = `${from}-${before}-${camsParam}`;
  const reset = resetKey ?? `${from}|${before}`;

  const load = useCallback(async () => {
    const list = await api<MotionBin[]>(
      "/api/review/activity/motion?" +
        queryString({ cameras: camsParam, after: from, before, scale: MOTION_TILE_SCALE }),
    );
    return { key: dataKey, list };
  }, [camsParam, dataKey, from, before]);
  const motion = usePolling(load, refreshMs);
  const bins = useMemo(() => (motion.data && motion.data.key === dataKey ? motion.data.list : undefined), [motion.data, dataKey]);
  const binList = useMemo(() => bins ?? [], [bins]);

  // Start at the latest 30 second segment: now for today's view (or the
  // rolling window), the end of the range for a past day.
  const latestStart = useCallback(() => {
    const end = Math.min(before, Math.floor(Date.now() / 1000));
    return Math.max(from, end - MOTION_SEGMENT_SECONDS);
  }, [from, before]);

  const [currentTime, setCurrentTime] = useState(latestStart);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(8);
  const [motionOnly, setMotionOnly] = useState(false);

  // A new range starts at its latest segment; a rolling refresh slides the
  // bounds while the resetKey stays the same, so the playhead is kept and
  // only clamped into the new window.
  const prevResetRef = useRef(reset);
  useEffect(() => {
    if (prevResetRef.current === reset) return;
    prevResetRef.current = reset;
    setCurrentTime(latestStart());
  }, [reset, latestStart]);

  useEffect(() => {
    setCurrentTime((t) => Math.min(Math.max(t, from), Math.max(from, before - 1)));
  }, [from, before]);

  const next = useMemo(() => nextMotionTime(binList, currentTime, before), [binList, currentTime, before]);
  const prev = useMemo(() => prevMotionTime(binList, currentTime, from), [binList, currentTime, from]);

  // Playback jumps from one motion bin to the next, at 500 / rate ms each,
  // like the reference Motion tab's time-lapse through significant motion.
  useEffect(() => {
    if (!playing) return;
    if (next === undefined) {
      setPlaying(false);
      return;
    }
    const delay = Math.max(30, 500 / rate);
    const timer = window.setTimeout(() => setCurrentTime(next), delay);
    return () => window.clearTimeout(timer);
  }, [playing, next, rate]);

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (next === undefined) {
      const first = nextMotionTime(binList, from - 1, before);
      if (first === undefined) return;
      if (first !== currentTime) setCurrentTime(first);
    }
    setPlaying(true);
  };

  const camerasToShow = useMemo(() => {
    if (cameraList.length > 0) return cameraList;
    const found = new Set<string>();
    for (const bin of binList) for (const cam of binCameras(bin)) found.add(cam);
    return [...found].sort();
  }, [cameraList, binList]);

  const segment = motionSegmentAt(currentTime, from, before, MOTION_SEGMENT_SECONDS);
  const activeCameras = useMemo(
    () => motionCamerasBetween(binList, segment.start, segment.end),
    [binList, segment.start, segment.end],
  );
  const shownCameras = motionOnly ? camerasToShow.filter((cam) => activeCameras.has(cam)) : camerasToShow;

  const loading = bins === undefined && motion.error === undefined && (motion.loading || !motion.data);
  const hasAnyMotion = binList.length > 0 || motionBins.length > 0;
  const maxSeek = Math.max(from, before - 1);
  const seekValue = Math.min(Math.max(currentTime, from), maxSeek);

  return (
    <Flex vertical gap={12} className="review-motion-review">
      {motion.error && (
        <Alert
          type="error"
          showIcon
          title="The motion cannot be read"
          description={motion.error}
          action={
            <Button size="small" onClick={motion.reload}>
              Try again
            </Button>
          }
        />
      )}
      {loading ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : !hasAnyMotion && !motion.error ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No motion data found." />
      ) : (
        <>
          <Flex justify="space-between" align="center" wrap gap={8} className="review-motion-controls">
            <Space wrap size={8}>
              <Button
                type="primary"
                shape="circle"
                aria-label={playing ? "Pause motion" : "Play motion"}
                icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                onClick={togglePlay}
                disabled={!hasAnyMotion}
              />
              <Button
                shape="circle"
                aria-label="Previous motion"
                icon={<StepBackwardOutlined />}
                disabled={prev === undefined}
                onClick={() => prev !== undefined && setCurrentTime(prev)}
              />
              <Button
                shape="circle"
                aria-label="Next motion"
                icon={<StepForwardOutlined />}
                disabled={next === undefined}
                onClick={() => next !== undefined && setCurrentTime(next)}
              />
              <Tag color="processing" style={{ marginInlineEnd: 0 }} aria-live="polite">
                {formatTimestamp(currentTime, timeConfig, false)}
              </Tag>
            </Space>
            <Space wrap size={12}>
              <Space size={6}>
                <Switch size="small" checked={motionOnly} onChange={setMotionOnly} aria-label="Motion only" />
                <Typography.Text>Motion only</Typography.Text>
              </Space>
              <Segmented
                size="small"
                aria-label="Motion playback speed"
                value={String(rate)}
                onChange={(v) => setRate(Number(v))}
                options={[4, 8, 12, 16].map((r) => ({ label: `${r}×`, value: String(r) }))}
              />
            </Space>
          </Flex>
          <Flex align="center" gap={8}>
            <input
              type="range"
              aria-label="Seek motion time"
              min={from}
              max={maxSeek}
              step={15}
              value={seekValue}
              onChange={(e) => setCurrentTime(Number(e.target.value))}
              style={{ flex: 1, minWidth: 80 }}
            />
            <Tooltip title="Reload motion">
              <Button size="small" icon={<ReloadOutlined />} aria-label="Reload motion" onClick={motion.reload} />
            </Tooltip>
          </Flex>
          <Timeline
            from={from}
            before={before}
            events={events}
            motion={motionBins}
            motionScale={BIN_SECONDS}
            selection={{ start: segment.start, end: segment.end }}
            cursor={currentTime}
            variant="review"
            compact
            timeConfig={timeConfig}
            resetKey={reset}
            ariaLabel="Motion timeline. Use arrow keys to move the playhead; Enter seeks."
            onCursorChange={(t) => setCurrentTime(t)}
            onSeek={(t) => setCurrentTime(t)}
            onSelectRange={(range) => setCurrentTime(range.start)}
            onEventActivate={(event) => onOpenEvent(event as Event)}
          />
          <Row gutter={[12, 12]}>
            {shownCameras.length === 0 ? (
              <Col span={24}>
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={motionOnly ? "No motion at this time." : "No cameras to preview."}
                />
              </Col>
            ) : (
              shownCameras.map((camera) => (
                <Col key={camera} xs={24} sm={12} lg={8}>
                  <PreviewTile
                    camera={camera}
                    at={currentTime}
                    from={from}
                    before={before}
                    timeConfig={timeConfig}
                    hasMotion={activeCameras.has(camera)}
                    onOpenPlayback={onOpenPlayback}
                  />
                </Col>
              ))
            )}
          </Row>
        </>
      )}
    </Flex>
  );
}

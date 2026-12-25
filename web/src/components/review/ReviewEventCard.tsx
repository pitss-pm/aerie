// ReviewEventCard is one event in the Review grid or list: its thumbnail with
// a loading state, clip affordance, hover/touch preview and selection toggle,
// and the metadata line of the event. Ctrl/Meta-click (or the checkbox)
// selects it for bulk actions; a plain click opens the detail drawer.

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Card, Flex, Space, Tag, Typography, theme } from "antd";
import { CheckOutlined, LoadingOutlined, PlayCircleFilled, VideoCameraOutlined } from "@ant-design/icons";
import type { Event } from "../../types";
import { PREVIEW_SPEED, clockTime, formatDuration, percent, previewClipUrl } from "../../lib/review";
import type { TimeConfig } from "../../lib/review";

// How long the pointer rests on a card before its preview loads, so moving
// across the page does not ask for every clip on the way.
const HOVER_DELAY_MS = 200;

function canHoverPreview(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  } catch {
    return false;
  }
}

function zonesOf(event: Event): string[] {
  return event.entered_zones.length ? event.entered_zones : event.zones;
}

// ReviewThumb shows the event picture, a loading shimmer until it arrives, a
// camera icon when no picture was kept or it fails, and the muted clip preview
// over the picture once it is playing, looped and sped up like a GIF. The play badge stays visible even when has_clip is
// false, because the node serves the clip endpoint regardless of that flag.
function ReviewThumb({
  event,
  compact,
  previewing,
  previewFailed,
  onPreviewFailed,
}: {
  event: Event;
  compact: boolean;
  previewing: boolean;
  previewFailed: boolean;
  onPreviewFailed: () => void;
}) {
  const { token } = theme.useToken();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [event.id]);

  const showImage = event.has_snapshot && !failed;
  const showVideo = previewing && !previewFailed;

  useEffect(() => {
    if (!showVideo) setPlaying(false);
  }, [showVideo]);

  const boxStyle = compact
    ? {
        width: 96,
        height: 54,
        flex: "0 0 auto",
        position: "relative" as const,
        overflow: "hidden",
        borderRadius: token.borderRadius,
        background: token.colorFillQuaternary,
        color: token.colorTextQuaternary,
      }
    : {
        width: "100%",
        aspectRatio: "16/9",
        position: "relative" as const,
        overflow: "hidden",
        background: token.colorFillQuaternary,
        color: token.colorTextQuaternary,
      };

  return (
    <div className="review-thumb" style={boxStyle} data-previewing={showVideo ? "true" : "false"}>
      {showImage ? (
        <>
          <img
            src={`/api/events/${encodeURIComponent(event.id)}/thumbnail.jpg`}
            alt=""
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
          {!loaded && <span className="review-thumb-loading" aria-hidden />}
        </>
      ) : (
        <div style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>
          <VideoCameraOutlined style={{ fontSize: compact ? 18 : 28 }} aria-label="No picture" />
        </div>
      )}
      {showVideo && (
        <video
          key={`${event.id}-preview`}
          className="review-thumb-video"
          data-playing={playing ? "true" : "false"}
          src={previewClipUrl(event)}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-label={`Preview of ${event.label} on ${event.camera}`}
          onLoadedMetadata={(ev) => {
            ev.currentTarget.playbackRate = PREVIEW_SPEED;
          }}
          onPlaying={() => setPlaying(true)}
          onError={onPreviewFailed}
        />
      )}
      {!playing && (
        <span className="review-thumb-badge" aria-hidden>
          {showVideo ? <LoadingOutlined spin /> : <PlayCircleFilled />}
        </span>
      )}
    </div>
  );
}

function EventCardBody({ event, timeConfig }: { event: Event; timeConfig: TimeConfig }) {
  const { token } = theme.useToken();
  const zones = zonesOf(event);
  return (
    <Flex vertical gap={6}>
      <Flex justify="space-between" gap={8} align="center">
        <Typography.Text strong ellipsis>
          {event.camera}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {clockTime(event.start_time, timeConfig)}
        </Typography.Text>
      </Flex>
      <Space size={4} wrap>
        <Tag style={{ marginInlineEnd: 0 }}>{event.sub_label ? `${event.label} · ${event.sub_label}` : event.label}</Tag>
        {event.stationary && (
          <Tag color="gold" style={{ marginInlineEnd: 0 }}>
            stationary
          </Tag>
        )}
        {event.end_time ? (
          <Tag style={{ marginInlineEnd: 0 }}>Ended</Tag>
        ) : (
          <Tag color="green" style={{ marginInlineEnd: 0 }}>
            Ongoing
          </Tag>
        )}
      </Space>
      {zones.length > 0 && (
        <Space size={4} wrap>
          {zones.slice(0, 2).map((z) => (
            <Tag key={z} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {z}
            </Tag>
          ))}
          {zones.length > 2 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              +{zones.length - 2}
            </Typography.Text>
          )}
        </Space>
      )}
      <Flex justify="space-between" style={{ fontSize: 12, color: token.colorTextSecondary }}>
        <span>{event.end_time ? formatDuration(event.end_time - event.start_time) : "ongoing"}</span>
        <span>score {percent(event.top_score)}</span>
      </Flex>
    </Flex>
  );
}

export type ReviewEventCardProps = {
  event: Event;
  active: boolean;
  selected: boolean;
  compact: boolean;
  previewing: boolean;
  timeConfig: TimeConfig;
  onOpen: (event: Event, trigger?: HTMLElement) => void;
  onToggleSelect: (id: string) => void;
  onPreviewStart: (id: string) => void;
  onPreviewEnd: (id: string) => void;
};

export default function ReviewEventCard({
  event,
  active,
  selected,
  compact,
  previewing,
  timeConfig,
  onOpen,
  onToggleSelect,
  onPreviewStart,
  onPreviewEnd,
}: ReviewEventCardProps) {
  const hoverTimer = useRef<number | undefined>(undefined);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  const clearHover = useCallback(() => {
    if (hoverTimer.current !== undefined) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = undefined;
    }
  }, []);

  useEffect(() => clearHover, [clearHover]);

  // Stop our own preview if the card unmounts (filter change, delete).
  useEffect(() => {
    if (!previewing) return;
    return () => onPreviewEnd(event.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing, event.id]);

  const onPointerEnter = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "touch") return;
    if (!canHoverPreview()) return;
    clearHover();
    setPreviewFailed(false);
    hoverTimer.current = window.setTimeout(() => onPreviewStart(event.id), HOVER_DELAY_MS);
  };

  const onPointerLeave = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.pointerType === "touch") return;
    clearHover();
    setPreviewFailed(false);
    if (previewing) onPreviewEnd(event.id);
  };

  // A right swipe on a touch screen plays the inline preview. The reference's
  // left swipe marks reviewed, which this node's API does not support (501),
  // so it is left out rather than faked.
  const onPointerDown = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.pointerType !== "touch") return;
    touchStart.current = { x: ev.clientX, y: ev.clientY };
    swiped.current = false;
  };

  const onPointerUp = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.pointerType !== "touch") return;
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const dx = ev.clientX - start.x;
    const dy = ev.clientY - start.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 50) {
      swiped.current = true;
      if (dx > 0) {
        setPreviewFailed(false);
        onPreviewStart(event.id);
      }
    }
  };

  const toggle = () => onToggleSelect(event.id);

  const onClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      toggle();
      return;
    }
    onOpen(event, ev.currentTarget as HTMLElement);
  };

  const onKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) toggle();
      else onOpen(event, ev.currentTarget as HTMLElement);
    }
  };

  return (
    <div
      id={`review-event-${event.id}`}
      className="review-event-card"
      data-active={active ? "true" : "false"}
      data-selected={selected ? "true" : "false"}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <button
        type="button"
        className="review-select-toggle"
        aria-label={selected ? `Deselect ${event.label} event on ${event.camera}` : `Select ${event.label} event on ${event.camera}`}
        aria-pressed={selected}
        onClick={(ev) => {
          ev.stopPropagation();
          toggle();
        }}
      >
        {selected && <CheckOutlined />}
      </button>
      <Card
        size="small"
        hoverable
        style={{ height: "100%" }}
        styles={{ body: { padding: compact ? 8 : 10 } }}
        cover={
          compact ? undefined : (
            <ReviewThumb
              event={event}
              compact={false}
              previewing={previewing}
              previewFailed={previewFailed}
              onPreviewFailed={() => {
                setPreviewFailed(true);
                onPreviewEnd(event.id);
              }}
            />
          )
        }
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`${event.label} on ${event.camera} at ${clockTime(event.start_time, timeConfig)}`}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {compact ? (
          <Flex gap={10} align="center">
            <ReviewThumb
              event={event}
              compact
              previewing={previewing}
              previewFailed={previewFailed}
              onPreviewFailed={() => {
                setPreviewFailed(true);
                onPreviewEnd(event.id);
              }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <EventCardBody event={event} timeConfig={timeConfig} />
            </div>
          </Flex>
        ) : (
          <EventCardBody event={event} timeConfig={timeConfig} />
        )}
      </Card>
    </div>
  );
}

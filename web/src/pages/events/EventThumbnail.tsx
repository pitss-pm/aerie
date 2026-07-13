// The picture of an event in the list, cards and grid: a camera icon stands in
// when no thumbnail was kept. A tooltip carries the metadata, chips overlay the
// score, label and relative time, and a clip plays a muted preview on hover.

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { Tooltip, theme } from "antd";
import { PlayCircleOutlined, VideoCameraOutlined } from "@ant-design/icons";
import type { EventRow } from "./useEvents";
import { useHlsPlayer } from "../../hooks/useHlsPlayer";
import { clipVodUrl, dateTimeOf, durationText, percent, timeAgo, timeOf, type UiConfig } from "./format";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

// HoverPreview plays a muted HLS clip over the thumbnail while hovered and
// falls back to the snapshot when the playlist cannot be played.
function HoverPreview({ src, poster }: { src: string; poster?: string }) {
  const player = useHlsPlayer(src);
  if (player.state === "error") {
    return poster ? (
      <img
        src={poster}
        alt=""
        data-hover-preview="poster"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
      />
    ) : null;
  }
  return (
    <video
      ref={player.videoRef}
      muted
      loop
      playsInline
      preload="auto"
      data-hover-preview="video"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" }}
    />
  );
}

export default function EventThumbnail({
  event,
  onOpen,
  width = 112,
  height = 63,
  fluid = false,
  ui = {},
  showMeta = true,
  preview = true,
}: {
  event: EventRow;
  onOpen: () => void;
  width?: number;
  height?: number;
  fluid?: boolean;
  ui?: UiConfig;
  showMeta?: boolean;
  preview?: boolean;
}) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [previewSrc, setPreviewSrc] = useState<string>();
  const showImage = event.has_snapshot && !failed;
  const base = `/api/events/${encodeURIComponent(event.id)}`;
  const poster = event.has_snapshot ? `${base}/snapshot.jpg` : undefined;

  useEffect(() => {
    setPreviewSrc(undefined);
  }, [event.id]);

  const canPreview = preview && event.has_clip && hovered && !prefersReducedMotion();
  const onEnter = () => {
    setHovered(true);
    if (preview && event.has_clip && !prefersReducedMotion()) {
      setPreviewSrc((cur) => cur ?? clipVodUrl(event));
    }
  };
  const onLeave = () => {
    setHovered(false);
    setPreviewSrc(undefined);
  };

  const chip = (extra?: CSSProperties): CSSProperties => ({
    position: "absolute",
    display: "inline-flex",
    alignItems: "center",
    gap: 3,
    padding: "0 5px",
    borderRadius: 4,
    background: token.colorBgMask,
    color: token.colorTextLightSolid,
    fontSize: 10,
    lineHeight: "17px",
    fontWeight: 600,
    maxWidth: "62%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    pointerEvents: "none",
    ...extra,
  });

  const tooltip = (
    <div data-testid="event-thumbnail-tooltip">
      <div>
        <strong>{event.camera}</strong> · {event.label}
        {event.sub_label ? ` (${event.sub_label})` : ""}
      </div>
      <div>
        {dateTimeOf(event.start_time, ui)}
        {event.end_time ? ` – ${timeOf(event.end_time, ui)}` : " – ongoing"} · {durationText(event)}
      </div>
      <div>Top score {percent(event.top_score)}</div>
    </div>
  );

  const labelText = event.sub_label ? `${event.label} · ${event.sub_label}` : event.label;

  return (
    <Tooltip title={tooltip} mouseEnterDelay={0.15}>
      <button
        type="button"
        className="event-thumb"
        data-event-thumb={event.id}
        onClick={onOpen}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onFocus={onEnter}
        onBlur={onLeave}
        aria-label={`Open ${event.label} event on ${event.camera}`}
        style={{
          position: "relative",
          display: "block",
          flex: "none",
          width: fluid ? "100%" : width,
          height: fluid ? "auto" : height,
          aspectRatio: fluid ? "16 / 9" : undefined,
          padding: 0,
          border: 0,
          borderRadius: token.borderRadius,
          overflow: "hidden",
          background: token.colorFillQuaternary,
          color: token.colorTextQuaternary,
          cursor: "pointer",
        }}
      >
        {showImage ? (
          <img
            src={`${base}/thumbnail.jpg`}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        ) : (
          <span style={{ display: "grid", placeItems: "center", width: "100%", height: "100%" }}>
            <VideoCameraOutlined style={{ fontSize: fluid ? 34 : Math.max(18, Math.round(height / 2.6)) }} aria-hidden />
          </span>
        )}
        {canPreview && previewSrc && <HoverPreview src={previewSrc} poster={showImage ? poster : undefined} />}
        {showMeta && (
          <>
            <span
              data-overlay="label"
              style={chip({ left: 4, top: 4, maxWidth: "70%", textAlign: "left", display: "block" })}
            >
              {labelText}
            </span>
            <span data-overlay="score" style={chip({ right: 4, top: 4, maxWidth: "40%" })}>
              {percent(event.top_score)}
            </span>
            <span data-overlay="time" style={chip({ left: 4, bottom: 4, maxWidth: "55%" })}>
              {timeAgo(event.start_time, Date.now() / 1000, ui)}
            </span>
          </>
        )}
        {event.has_clip && (
          <span
            aria-hidden
            data-overlay="clip"
            style={chip({ right: 4, bottom: 4, maxWidth: "40%" })}
          >
            <PlayCircleOutlined style={{ fontSize: 10 }} /> clip
          </span>
        )}
      </button>
    </Tooltip>
  );
}

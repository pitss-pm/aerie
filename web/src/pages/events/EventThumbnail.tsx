// The picture of an event in the list and on cards; a camera icon stands in
// when no thumbnail was kept.

import { useState } from "react";
import { theme } from "antd";
import { PlayCircleOutlined, VideoCameraOutlined } from "@ant-design/icons";
import type { EventRow } from "./useEvents";

export default function EventThumbnail({
  event,
  onOpen,
  width = 112,
  height = 63,
  fluid = false,
}: {
  event: EventRow;
  onOpen: () => void;
  width?: number;
  height?: number;
  fluid?: boolean;
}) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  const showImage = event.has_snapshot && !failed;

  return (
    <button
      type="button"
      className="event-thumb"
      onClick={onOpen}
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
          src={`/api/events/${event.id}/thumbnail.jpg`}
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
      {event.has_clip && (
        <span
          aria-hidden
          style={{
            position: "absolute",
            right: 6,
            bottom: 6,
            display: "inline-flex",
            alignItems: "center",
            gap: 3,
            padding: "0 6px",
            borderRadius: 4,
            background: "#000000b3",
            color: "#fff",
            fontSize: 10,
            lineHeight: "18px",
            fontWeight: 600,
          }}
        >
          <PlayCircleOutlined style={{ fontSize: 10 }} /> clip
        </span>
      )}
    </button>
  );
}

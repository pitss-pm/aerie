// The event clip player: plays the seekable HLS VOD playlist of the recordings
// around the event (native HLS on Safari, MSE through useHlsPlayer elsewhere).
// Only when the playlist cannot be loaded does it fall back to the downloadable
// MP4 stream, with a note that seeking is unavailable and an error if that
// fails too.

import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Flex, Spin } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { useHlsPlayer } from "../../hooks/useHlsPlayer";
import { clipVodUrl } from "./format";
import type { EventRow } from "./useEvents";

export default function EventClipPlayer({ event }: { event: EventRow }) {
  const base = `/api/events/${encodeURIComponent(event.id)}`;
  const poster = event.has_snapshot ? `${base}/snapshot.jpg` : undefined;
  // Keep the playlist bounds stable while this event is open.
  const vodSrc = useMemo(
    () => clipVodUrl(event, Date.now() / 1000),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [event.id, event.camera, event.start_time, event.end_time],
  );
  const [fallback, setFallback] = useState(false);
  const [fallbackError, setFallbackError] = useState<string>();
  const player = useHlsPlayer(fallback ? null : vodSrc);

  // The HLS hook reports a failure (missing recordings, codec unsupported,
  // HTTP 501): drop to the MP4 stream once.
  useEffect(() => {
    if (!fallback && player.state === "error") setFallback(true);
  }, [fallback, player.state]);

  const retryVod = () => {
    setFallback(false);
    setFallbackError(undefined);
    player.reload();
  };

  const videoStyle = {
    width: "100%",
    maxHeight: 320,
    display: "block",
    background: "#000",
    borderRadius: 12,
  };

  if (fallback) {
    return (
      <Flex vertical gap={8}>
        <Alert
          type="warning"
          showIcon
          title="Seekable playback is not available for this clip."
          description={
            <Flex vertical gap={8} align="flex-start" style={{ minWidth: 0, width: "100%" }}>
              <span style={{ overflowWrap: "anywhere" }}>
                Playing the download stream instead; seeking may not work.
                {player.error ? ` (${player.error})` : ""}
              </span>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={retryVod}
                style={{ whiteSpace: "normal", height: "auto", maxWidth: "100%", textAlign: "left" }}
              >
                Try seekable playback
              </Button>
            </Flex>
          }
          style={{ alignItems: "flex-start" }}
        />
        {fallbackError ? (
          <Alert type="error" showIcon title="The clip cannot be played" description={fallbackError} />
        ) : (
          <video
            controls
            playsInline
            preload="metadata"
            data-clip-player="fallback"
            src={`${base}/clip.mp4`}
            poster={poster}
            onError={() => setFallbackError("The download stream could not be played.")}
            style={videoStyle}
          />
        )}
      </Flex>
    );
  }

  return (
    <div style={{ position: "relative" }}>
      <video
        key={vodSrc}
        ref={player.videoRef}
        controls
        playsInline
        muted
        preload="auto"
        data-clip-player="vod"
        data-vod-src={vodSrc}
        aria-label={`Clip of ${event.label} event on ${event.camera}`}
        poster={poster}
        style={videoStyle}
      />
      {player.state === "loading" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            pointerEvents: "none",
          }}
        >
          <Spin />
        </div>
      )}
    </div>
  );
}

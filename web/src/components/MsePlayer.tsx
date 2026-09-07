import { useEffect, useRef } from "react";
import type { CSSProperties, RefObject, SyntheticEvent } from "react";
import { useMsePlayer } from "../hooks/useMsePlayer";
import { prettyCameraName, type StreamStats } from "../lib/live";

type Props = {
  camera: string;
  paused?: boolean;
  reloadKey?: number;
  muted?: boolean;
  label?: string;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onState?: (state: string, detail?: string) => void;
  onResolution?: (size: { width: number; height: number }) => void;
  onStats?: (stats: StreamStats) => void;
  className?: string;
  style?: CSSProperties;
};

// MsePlayer shows a camera's live stream in a video element.
export default function MsePlayer({
  camera,
  paused,
  reloadKey,
  muted = true,
  label,
  videoRef,
  onState,
  onResolution,
  onStats,
  className,
  style,
}: Props) {
  const video = useMsePlayer(camera, onState, { paused, reloadKey, onStats });
  const resolutionRef = useRef(onResolution);
  useEffect(() => {
    resolutionRef.current = onResolution;
  }, [onResolution]);

  useEffect(() => {
    const el = video.current;
    if (el) el.muted = muted;
  }, [muted, video]);

  // Keep the hook's ref and an optional caller ref pointed at the element.
  const setRef = (el: HTMLVideoElement | null) => {
    video.current = el;
    if (videoRef) videoRef.current = el;
  };

  const handleMetadata = (e: SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    if (el.videoWidth > 0 && el.videoHeight > 0) {
      resolutionRef.current?.({ width: el.videoWidth, height: el.videoHeight });
    }
  };

  return (
    <video
      ref={setRef}
      muted={muted}
      autoPlay
      playsInline
      aria-label={label ?? `${prettyCameraName(camera)} live stream`}
      onLoadedMetadata={handleMetadata}
      className={className}
      style={{ width: "100%", background: "#000", display: "block", objectFit: "contain", ...style }}
    />
  );
}

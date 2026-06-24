import { useEffect } from "react";
import type { CSSProperties } from "react";
import { useMsePlayer } from "../hooks/useMsePlayer";

type Props = {
  camera: string;
  paused?: boolean;
  reloadKey?: number;
  muted?: boolean;
  onState?: (state: string, detail?: string) => void;
  className?: string;
  style?: CSSProperties;
};

// MsePlayer shows a camera's live stream in a video element.
export default function MsePlayer({ camera, paused, reloadKey, muted = true, onState, className, style }: Props) {
  const video = useMsePlayer(camera, onState, { paused, reloadKey });

  useEffect(() => {
    const el = video.current;
    if (el) el.muted = muted;
  }, [muted, video]);

  return (
    <video
      ref={video}
      muted={muted}
      autoPlay
      playsInline
      className={className}
      style={{ width: "100%", aspectRatio: "16/9", background: "#000", display: "block", objectFit: "contain", ...style }}
    />
  );
}

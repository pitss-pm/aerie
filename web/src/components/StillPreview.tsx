import { useCallback, useEffect, useRef, useState } from "react";
import { VideoCameraOutlined } from "@ant-design/icons";
import { prettyCameraName, snapshotUrl } from "../lib/live";

type Props = {
  camera: string;
  // Active is false while the tab is hidden or the tile is off screen; the
  // still does not refresh then.
  active?: boolean;
  refreshMs?: number;
  className?: string;
};

// StillPreview shows the newest still this node has for a camera, refreshed
// while the tile is visible, so idle cameras do not keep an MSE stream open.
// Every refresh retries after a failed still, and becoming active again
// refreshes immediately.
export default function StillPreview({ camera, active = true, refreshMs = 30000, className }: Props) {
  const [tick, setTick] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const prevCamera = useRef(camera);
  const prevActive = useRef(active);

  // bump always moves the cache-busted URL forward, even within one
  // millisecond, so the browser requests the still again.
  const bump = useCallback(() => setTick((t) => Math.max(Date.now(), t + 1)), []);

  useEffect(() => {
    if (prevCamera.current === camera) return;
    prevCamera.current = camera;
    setFailed(false);
    bump();
  }, [camera, bump]);

  useEffect(() => {
    const wasActive = prevActive.current;
    prevActive.current = active;
    if (active && !wasActive) {
      setFailed(false);
      bump();
    }
  }, [active, bump]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setFailed(false);
      bump();
    }, refreshMs);
    return () => clearInterval(timer);
  }, [active, refreshMs, camera, bump]);

  const pretty = prettyCameraName(camera);
  const src = `${snapshotUrl(camera)}?t=${tick}`;

  return (
    <div className={`cam-still ${className ?? ""}`.trim()}>
      {failed ? (
        <div className="cam-still-empty">
          <VideoCameraOutlined />
          <span>No still frame available</span>
          <span className="cam-still-retry">{active ? "Retrying automatically" : "Refresh paused"}</span>
        </div>
      ) : (
        <img
          key={`${camera}:${tick}`}
          src={src}
          alt={`${pretty} latest frame`}
          draggable={false}
          onError={() => setFailed(true)}
          onLoad={() => setFailed(false)}
        />
      )}
    </div>
  );
}

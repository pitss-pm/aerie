import { rate as formatRate } from "../lib/format";
import type { StreamStats } from "../lib/live";

type Props = {
  stats?: StreamStats;
  variant?: "compact" | "full";
  className?: string;
};

const seconds = (value: number) => `${value.toFixed(1)} s`;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

// LiveStreamStats renders the stream's measured playback figures: websocket
// bandwidth and the video element's frame counts and resolution.
export default function LiveStreamStats({ stats, variant = "compact", className }: Props) {
  const s = stats;
  const rows: Array<[string, string]> = [
    ["Stream type", s?.streamType ?? "MSE"],
    ["Bandwidth", s ? formatRate(s.bandwidth) : "–"],
    ["Resolution", s && s.width > 0 && s.height > 0 ? `${s.width}×${s.height}` : "–"],
    ["Latency", s ? seconds(s.latency) : "–"],
    ["Total frames", s ? String(s.totalFrames) : "–"],
    ["Dropped frames", s ? String(s.droppedFrames) : "–"],
    ["Decoded frames", s ? String(s.decodedFrames) : "–"],
    ["Dropped frame rate", s ? percent(s.droppedFrameRate) : "–"],
  ];

  if (variant === "compact") {
    return (
      <div className={`live-stream-stats live-stream-stats-compact ${className ?? ""}`.trim()} aria-label="Stream stats">
        <div className="live-stats-row">
          <span>{s?.streamType ?? "MSE"}</span>
          <span>{s ? formatRate(s.bandwidth) : "–"}</span>
          {s && s.width > 0 && s.height > 0 && (
            <span>
              {s.width}×{s.height}
            </span>
          )}
        </div>
        <div className="live-stats-row">
          <span>{s ? `${s.totalFrames} frames` : "– frames"}</span>
          <span>{s ? `${s.droppedFrames} dropped` : "– dropped"}</span>
          {s && <span>{percent(s.droppedFrameRate)}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className={`live-stream-stats live-stream-stats-full ${className ?? ""}`.trim()}>
      <div className="live-stats-title">Stream stats</div>
      <dl className="live-stats-grid">
        {rows.map(([label, value]) => (
          <div key={label} className="live-stats-item">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

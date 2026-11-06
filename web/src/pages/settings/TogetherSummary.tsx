// TogetherSummary shows "What these settings add up to" from the settings
// in effect and the live drafts of segment, hot window, smallest file and
// longest wait. It sits at the top of Storage, Memory and Features.

import { Card } from "antd";
import { InfoCircleOutlined } from "@ant-design/icons";
import { MB, ago, sizeLabel } from "./format";
import type { SettingsData } from "./types";

export default function TogetherSummary({
  settings,
  segment,
  hot,
  minSize,
  maxWait,
}: {
  settings: SettingsData;
  segment: number | null;
  hot: number | null;
  minSize?: number | null;
  maxWait?: number | null;
}) {
  const n = Math.max(settings.cameras.length, 1);
  const rate = settings.system.rate;
  const each = rate / n;
  const seg = segment || settings.recording.segment;
  const hotWindow = hot || settings.recording.hot_window;
  const minMB =
    minSize === undefined ? (settings.files.min_size ? Math.round(settings.files.min_size / MB) : 0) : (minSize ?? 0);
  const min = minMB * MB;
  const wait = maxWait || settings.files.max_wait;
  const span = min && each ? Math.max(seg, Math.min(wait, min / each)) : seg;
  const lines = !rate
    ? ["Waiting for camera data to estimate."]
    : [
        `${n} ${n === 1 ? "camera sends" : "cameras send"} ${(rate / 1e6).toFixed(2)} MB a second, about ${sizeLabel(rate * 86400)} a day.`,
        `Video reaches storage about ${ago(span)} after it was recorded, in files of about ${sizeLabel(
          each * span,
        )}: roughly ${Math.round((n * 86400) / span).toLocaleString()} files a day. A crash can lose up to ${ago(span)}.`,
        `Keeping ${ago(hotWindow)} for instant playback needs about ${sizeLabel(rate * (hotWindow + span))} of the ${sizeLabel(
          settings.system.budget,
        )} available.`,
        `If storage cannot be reached, video is held for about ${ago(settings.system.budget / rate)} before the oldest is lost.`,
      ];
  return (
    <Card className="summary-card" styles={{ body: { padding: 16 } }}>
      <div role="status" aria-live="polite">
        <div className="summary-title">
          <InfoCircleOutlined />
          What these settings add up to
        </div>
        {lines.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </Card>
  );
}

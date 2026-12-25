// Graphics card: which one ffmpeg may use, what is in use now, and why the CPU
// does the work when a card was asked for.

import { useState } from "react";
import { Alert, Button, Card, Select, Tag } from "antd";
import { usePolling } from "../../hooks/usePolling";
import { request } from "./api";
import { FeedbackAlert, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, GpuStatus } from "./types";

const MODES = [
  { value: "off", label: "Off (CPU)" },
  { value: "auto", label: "Automatic" },
  { value: "nvidia", label: "NVIDIA" },
  { value: "amd", label: "AMD" },
  { value: "intel", label: "Intel" },
];

const load = () => request<GpuStatus>("/api/aerie/gpu");

export function ffmpegText(gpu: GpuStatus): string {
  if (gpu.checking) return "Trying the graphics card…";
  if (!gpu.active) return gpu.mode === "off" ? "No graphics card is used" : "The graphics card cannot be used";
  const n = gpu.cameras.length;
  return `${gpu.device}, analysing ${n} ${n === 1 ? "camera" : "cameras"}`;
}

export default function GpuCard() {
  const { data: gpu, error, reload } = usePolling(load, 5000, { serial: true });
  const [draft, setDraft] = useState<string>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const mode = draft ?? gpu?.mode ?? "off";
  useUnsavedChanges("gpu", gpu !== undefined && mode !== gpu.mode);

  const save = async () => {
    setSaving(true);
    setFeedback({ kind: "info", text: mode === "off" ? "Applying…" : "Trying the graphics card…" });
    try {
      await request("/api/aerie/settings/gpu", "PUT", { mode });
      const now = await load();
      reload();
      setFeedback(
        mode === "off" || now.active
          ? { kind: "ok", text: "Saved and in use." }
          : { kind: "warning", text: "Saved, but the graphics card cannot be used, so the CPU does the work." },
      );
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const detector = gpu?.detector;
  return (
    <Card className="settings-section-card" title="Graphics card">
      <SettingRow
        id="gpu-mode"
        label="Decode video on"
        help="Used to look for motion and for live view in browsers that cannot play the camera's own video."
        why="Takes work off the CPU. Recordings are stored as the camera sends them either way. If the card fails, the CPU takes over."
      >
        <Select
          id="gpu-mode"
          aria-label="Decode video on"
          value={mode}
          onChange={(value) => {
            setDraft(value);
            setFeedback(undefined);
          }}
          options={MODES}
          disabled={!gpu || saving}
          style={{ width: 180 }}
        />
      </SettingRow>

      {gpu && (
        <dl className="settings-gpu-status">
          <dt>Video (ffmpeg)</dt>
          <dd>
            <Tag color={gpu.active ? "success" : gpu.reason ? "warning" : "default"}>{gpu.active ? "GPU" : "CPU"}</Tag>
            <span>{ffmpegText(gpu)}</span>
          </dd>
          {detector && (
            <>
              <dt>Object detector</dt>
              <dd>
                <Tag color={detector.error || detector.reason ? "warning" : detector.device === "CPU" ? "default" : "success"}>
                  {detector.error ? "Offline" : detector.device === "CPU" ? "CPU" : "GPU"}
                </Tag>
                <span>
                  {detector.error ?? [detector.device !== "CPU" && detector.device, detector.runtime, detector.model].filter(Boolean).join(" · ")}
                </span>
              </dd>
            </>
          )}
        </dl>
      )}
      {gpu?.reason && <Alert className="settings-feedback" type="warning" showIcon title={`Video is decoded on the CPU: ${gpu.reason}`} />}
      {gpu?.active && gpu.encode_reason && (
        <Alert className="settings-feedback" type="info" showIcon title={`The card decodes but does not encode: ${gpu.encode_reason}`} />
      )}
      {gpu?.fallbacks.map((f) => (
        <Alert key={f.camera} className="settings-feedback" type="warning" showIcon title={`${f.camera} uses the CPU: ${f.reason}`} />
      ))}
      {detector?.reason && (
        <Alert className="settings-feedback" type="warning" showIcon title={`Objects are found on the CPU: ${detector.reason}`} />
      )}
      <FeedbackAlert feedback={feedback ?? (error ? { kind: "error", text: error } : undefined)} />

      <div className="settings-actions">
        <Button type="primary" onClick={() => void save()} loading={saving} disabled={!gpu || saving}>
          {gpu && mode === gpu.mode && mode !== "off" ? "Try again" : "Apply"}
        </Button>
      </div>
    </Card>
  );
}

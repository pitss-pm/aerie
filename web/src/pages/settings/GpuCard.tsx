// Graphics card: which one ffmpeg may use, for all cameras and for single ones,
// what each camera uses now, and why that is the CPU when a card was asked for.

import { useState } from "react";
import { Alert, Button, Card, Select, Tag } from "antd";
import { usePolling } from "../../hooks/usePolling";
import { request } from "./api";
import { FeedbackAlert, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, GpuStatus } from "./types";

const LABELS: Record<string, string> = { off: "Off (CPU)", auto: "Automatic", nvidia: "NVIDIA", amd: "AMD", intel: "Intel" };
const MODES = Object.entries(LABELS).map(([value, label]) => ({ value, label }));

const load = () => request<GpuStatus>("/api/aerie/gpu");

type Draft = { mode?: string; cameras: Record<string, string> };

// cameraState tells what a camera's video is decoded on now.
export function cameraState(gpu: GpuStatus, camera: string): { tag: string; color: string; text: string } {
  const mode = gpu.own[camera] || gpu.mode;
  const failed = gpu.fallbacks.find((f) => f.camera === camera);
  if (failed) return { tag: "CPU", color: "warning", text: failed.reason };
  if (mode === "off") return { tag: "CPU", color: "default", text: "" };
  if (gpu.checking) return { tag: "…", color: "default", text: "Trying the graphics card" };
  const choice = gpu.choices[mode];
  if (!choice?.active) return { tag: "CPU", color: "warning", text: "The graphics card cannot be used" };
  if (gpu.cameras.includes(camera)) return { tag: "GPU", color: "success", text: choice.device };
  return { tag: "Idle", color: "default", text: `${choice.device}, when its video is analysed` };
}

export default function GpuCard() {
  const { data: gpu, error, reload } = usePolling(load, 5000, { serial: true });
  const [draft, setDraft] = useState<Draft>({ cameras: {} });
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const mode = draft.mode ?? gpu?.mode ?? "off";
  const own = (camera: string) => draft.cameras[camera] ?? gpu?.own[camera] ?? "";
  const all = gpu?.all_cameras ?? [];
  const changed = all.filter((camera) => own(camera) !== (gpu?.own[camera] ?? ""));
  const dirty = gpu !== undefined && (mode !== gpu.mode || changed.length > 0);
  const anyCard = mode !== "off" || all.some((camera) => own(camera) !== "" && own(camera) !== "off");
  useUnsavedChanges("gpu", dirty);

  const change = (part: (d: Draft) => Draft) => {
    setDraft(part);
    setFeedback(undefined);
  };

  const save = async () => {
    setSaving(true);
    setFeedback({ kind: "info", text: anyCard ? "Trying the graphics card…" : "Applying…" });
    try {
      const cameras = Object.fromEntries(changed.map((camera) => [camera, own(camera)]));
      await request("/api/aerie/settings/gpu", "PUT", { mode, cameras });
      const now = await load();
      reload();
      setFeedback(
        Object.values(now.choices).every((c) => c.active)
          ? { kind: "ok", text: "Saved and in use." }
          : { kind: "warning", text: "Saved, but a graphics card cannot be used, so the CPU does its work." },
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
        label="Default for all cameras"
        help="What decodes the video of cameras that have no choice of their own below."
        why="Takes the work of looking for motion, and of live view in browsers that cannot play the camera's own video, off the CPU. Recordings are stored as the camera sends them either way. If the card fails, the CPU takes over."
      >
        <Select
          id="gpu-mode"
          aria-label="Default for all cameras"
          value={mode}
          onChange={(value) => change((d) => ({ ...d, mode: value }))}
          options={MODES}
          disabled={!gpu || saving}
          style={{ width: 200 }}
        />
      </SettingRow>

      {gpu && all.length > 0 && (
        <ul className="settings-gpu-cameras" aria-label="Graphics card by camera">
          {all.map((camera) => {
            const state = cameraState(gpu, camera);
            return (
              <li key={camera}>
                <span className="settings-gpu-camera">{camera}</span>
                <span className="settings-gpu-state">
                  <Tag color={state.color}>{state.tag}</Tag>
                  <span>{state.text}</span>
                </span>
                <Select
                  aria-label={`Decode ${camera} on`}
                  value={own(camera)}
                  onChange={(value) => change((d) => ({ ...d, cameras: { ...d.cameras, [camera]: value } }))}
                  options={[{ value: "", label: `Default: ${LABELS[mode] ?? mode}` }, ...MODES]}
                  disabled={saving}
                  style={{ width: 200 }}
                />
              </li>
            );
          })}
        </ul>
      )}

      {gpu &&
        Object.entries(gpu.choices).map(([name, choice]) =>
          choice.reason ? (
            <Alert key={name} className="settings-feedback" type="warning" showIcon title={`${LABELS[name] ?? name} cannot be used: ${choice.reason}`} />
          ) : choice.encode_reason ? (
            <Alert key={name} className="settings-feedback" type="info" showIcon title={`${choice.device} decodes but does not encode: ${choice.encode_reason}`} />
          ) : null,
        )}

      {detector && (
        <dl className="settings-gpu-status">
          <dt>Object detector</dt>
          <dd>
            <Tag color={detector.error || detector.reason ? "warning" : detector.device === "CPU" ? "default" : "success"}>
              {detector.error ? "Offline" : detector.device === "CPU" ? "CPU" : "GPU"}
            </Tag>
            <span>
              {detector.error ?? [detector.device !== "CPU" && detector.device, detector.runtime, detector.model].filter(Boolean).join(" · ")}
            </span>
          </dd>
        </dl>
      )}
      {detector?.reason && (
        <Alert className="settings-feedback" type="warning" showIcon title={`Objects are found on the CPU: ${detector.reason}`} />
      )}
      <FeedbackAlert feedback={feedback ?? (error ? { kind: "error", text: error } : undefined)} />

      <div className="settings-actions">
        <Button type="primary" onClick={() => void save()} loading={saving} disabled={!gpu || saving}>
          {gpu && !dirty && anyCard ? "Try again" : "Apply"}
        </Button>
      </div>
    </Card>
  );
}

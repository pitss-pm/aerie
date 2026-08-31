// File size card: the smallest file uploaded and how long a camera waits for
// it to fill, with a live explanation of what that means at the current rate.

import { useState, type FormEvent } from "react";
import { Button, Card } from "antd";
import { request } from "./api";
import { filesDraftFrom, useFilesDraft } from "./drafts";
import { MB, sizeLabel } from "./format";
import { EffectBox, FeedbackAlert, NumberField, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, SettingsData } from "./types";

export function filesEffectText(settings: SettingsData, minSize: number | null, maxWait: number | null): string {
  const min = (minSize ?? 0) * MB;
  const wait = maxWait ?? 0;
  const n = settings.cameras.length;
  const rate = settings.system.rate / Math.max(n, 1);
  if (!min) return `Each recording of ${Math.round(settings.recording.segment)} seconds is one file.`;
  if (min > 256 * MB) {
    return "At most 256 MB: a file is read whole before it plays, and each camera holds one in memory while it fills.";
  }
  if (!rate) return "";
  const secs = Math.max(settings.recording.segment, min / rate);
  return secs > wait
    ? `A camera of average rate has only about ${sizeLabel(rate * wait)} after ${Math.round(
        wait,
      )} seconds, so the wait ends its files before they reach this size. Raising the size changes nothing for such cameras.`
    : `At the cameras' average rate a file fills in about ${Math.round(secs)} seconds. Busier cameras fill theirs sooner.`;
}

export default function FilesCard({
  settings,
  onSaved,
}: {
  settings: SettingsData;
  onSaved: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useFilesDraft(settings);
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const savedDraft = filesDraftFrom(settings);
  useUnsavedChanges("files", draft.minSize !== savedDraft.minSize || draft.maxWait !== savedDraft.maxWait);

  const save = async () => {
    if (saving) return;
    setFeedback(undefined);
    let minMB = 0;
    if (draft.minSize !== null) {
      if (!Number.isInteger(draft.minSize) || draft.minSize < 1 || draft.minSize > 256) {
        setFeedback({ kind: "error", text: "Smallest file must be a whole number between 1 and 256 MB, or empty." });
        return;
      }
      minMB = draft.minSize;
    }
    if (draft.maxWait === null || !Number.isInteger(draft.maxWait) || draft.maxWait < 5 || draft.maxWait > 3600) {
      setFeedback({ kind: "error", text: "Wait must be a whole number between 5 and 3600 seconds." });
      return;
    }
    setFeedback({ kind: "info", text: "Saving…" });
    setSaving(true);
    try {
      await request("/api/aerie/settings/files", "PUT", { min_size: minMB * MB, max_wait: draft.maxWait });
      await onSaved();
      setFeedback({ kind: "ok", text: "Saved and in use." });
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void save();
  };

  return (
    <Card className="settings-section-card" title="File size">
      <form onSubmit={submit} noValidate>
        <SettingRow
          id="min-size"
          label="Smallest file to upload"
          help="A camera’s short recordings are joined until they reach this. Empty uploads each one by itself. Up to 256 MB."
          why="Larger means fewer files, but video reaches storage later, stays only in memory longer, and takes longer to start playing. Each camera holds up to this much memory while its file fills."
        >
          <NumberField
            id="min-size"
            ariaLabel="Smallest file to upload"
            value={draft.minSize}
            onChange={(v) => {
              setDraft((d) => ({ ...d, minSize: v }));
              setFeedback(undefined);
            }}
            min={1}
            max={256}
            unit="MB"
          />
        </SettingRow>

        <SettingRow
          id="max-wait"
          label="But wait at most"
          help="Upload what there is after this long, even if the file is still small. 5 to 3600 seconds."
          why="This is the most video a crash or power cut can lose. A shorter wait wins over the smallest size for slow cameras."
        >
          <NumberField
            id="max-wait"
            ariaLabel="But wait at most"
            value={draft.maxWait}
            onChange={(v) => {
              setDraft((d) => ({ ...d, maxWait: v }));
              setFeedback(undefined);
            }}
            min={5}
            max={3600}
            unit="seconds"
          />
        </SettingRow>

        <EffectBox text={filesEffectText(settings, draft.minSize, draft.maxWait)} />
        <FeedbackAlert feedback={feedback} />

        <div className="settings-actions">
          <Button type="primary" htmlType="submit" loading={saving} disabled={saving}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}

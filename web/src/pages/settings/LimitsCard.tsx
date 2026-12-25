// Upload limits card: the most all uploads may send a second and how many run
// at once, with a warning when the limit is below what the cameras record.

import { useEffect, useState, type FormEvent } from "react";
import { Button, Card } from "antd";
import { request } from "./api";
import { EffectBox, FeedbackAlert, NumberField, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, SettingsData } from "./types";

// Speeds are shown as elsewhere in the UI: 1 MB a second is 1,000,000 bytes.
const MBPS = 1e6;

type Draft = { rate: number | null; concurrency: number | null };

const draftFrom = (settings: SettingsData): Draft => ({
  rate: settings.limits.max_rate ? Math.round(settings.limits.max_rate / (MBPS / 100)) / 100 : null,
  concurrency: settings.limits.concurrency,
});

export function limitsEffectText(settings: SettingsData, rate: number | null): string {
  if (!rate) return "Uploads use as much of the connection as they can.";
  const recorded = settings.system.rate / MBPS;
  if (recorded > 0 && rate <= recorded) {
    return `The cameras record ${recorded.toFixed(2)} MB a second, so this limit is too low to keep up: video waits in memory and the oldest is lost when it is full.`;
  }
  const bits = `${Number((rate * 8).toFixed(1))} Mbit/s of your connection`;
  return recorded > 0
    ? `At most ${bits}. The cameras record ${recorded.toFixed(2)} MB a second.`
    : `At most ${bits}.`;
}

export default function LimitsCard({
  settings,
  onSaved,
}: {
  settings: SettingsData;
  onSaved: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(settings));
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const saved = draftFrom(settings);
  useUnsavedChanges("limits", draft.rate !== saved.rate || draft.concurrency !== saved.concurrency);

  // Follow the saved values only when they change, not on every reload.
  const snapshot = JSON.stringify(saved);
  useEffect(() => {
    setDraft(JSON.parse(snapshot) as Draft);
  }, [snapshot]);

  const change = (part: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...part }));
    setFeedback(undefined);
  };

  const save = async () => {
    if (saving) return;
    setFeedback(undefined);
    const { rate, concurrency } = draft;
    if (rate !== null && !(rate >= 0.1 && rate <= 10000)) {
      setFeedback({ kind: "error", text: "Speed limit must be between 0.1 and 10000 MB/s, or empty." });
      return;
    }
    if (concurrency === null || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) {
      setFeedback({ kind: "error", text: "Uploads at once must be a whole number between 1 and 64." });
      return;
    }
    setFeedback({ kind: "info", text: "Saving…" });
    setSaving(true);
    try {
      // An untouched speed is sent back exactly as it was.
      const max_rate = rate === saved.rate ? settings.limits.max_rate : Math.round((rate ?? 0) * MBPS);
      await request("/api/aerie/settings/upload-limits", "PUT", { max_rate, concurrency });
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
    <Card className="settings-section-card" title="Upload limits">
      <form onSubmit={submit} noValidate>
        <SettingRow
          id="max-rate"
          label="Upload speed limit"
          help="The most all uploads together may send. Empty is no limit."
          why="Leaves room on the connection for everything else. A local disk is not limited. In a mesh, each device has this limit."
        >
          <NumberField
            id="max-rate"
            ariaLabel="Upload speed limit"
            value={draft.rate}
            onChange={(rate) => change({ rate })}
            min={0.1}
            max={10000}
            step={0.1}
            inputMode="decimal"
            unit="MB/s"
            placeholder="No limit"
          />
        </SettingRow>

        <SettingRow
          id="concurrency"
          label="Uploads at once"
          help="How many files are sent at the same time, 1 to 64."
          why="More helps when storage answers slowly. Fewer is gentler on the connection and on the storage service’s request limits."
        >
          <NumberField
            id="concurrency"
            ariaLabel="Uploads at once"
            value={draft.concurrency}
            onChange={(concurrency) => change({ concurrency })}
            min={1}
            max={64}
          />
        </SettingRow>

        <EffectBox text={limitsEffectText(settings, draft.rate)} />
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

// Retention card: how long video is kept, per-camera day overrides, a live
// preview of what would be deleted, and the permanent-deletion confirmation.

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Card, Modal, Switch, Typography } from "antd";
import { ApiError, request } from "./api";
import { GB, dayLabel, sizeLabel, whole } from "./format";
import { EffectBox, FeedbackAlert, NumberField, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, RetentionData, RetentionPreview, RetentionSettings } from "./types";

type Draft = {
  enabled: boolean;
  days: number | null;
  quiet: number | null;
  max: number | null;
  free: number | null;
  cameraDays: Record<string, number | null>;
};

const draftFrom = (settings: RetentionSettings, cameras: string[]): Draft => {
  const cameraDays: Record<string, number | null> = {};
  for (const name of cameras) cameraDays[name] = settings.camera_days?.[name] || null;
  return {
    enabled: settings.enabled,
    days: settings.days ? Math.round(settings.days) : null,
    quiet: settings.quiet_days ? Math.round(settings.quiet_days) : null,
    max: settings.max_size ? Math.round(settings.max_size / GB) : null,
    free: settings.min_free ? Math.round(settings.min_free / GB) : null,
    cameraDays,
  };
};

// readDraft turns the form into settings, or throws the message to show.
function readDraft(draft: Draft, cameras: string[]): RetentionSettings {
  const s: RetentionSettings = {
    enabled: draft.enabled,
    days: whole(draft.days, "Days", 1),
    quiet_days: whole(draft.quiet, "Days for video without motion", 1),
    max_size: whole(draft.max, "The maximum size", 1) * GB,
    min_free: whole(draft.free, "Free space", 1) * GB,
    camera_days: {},
  };
  for (const name of cameras) {
    const d = whole(draft.cameraDays[name] ?? null, `Days for ${name}`, 1);
    if (d) s.camera_days[name] = d;
  }
  return s;
}

const hasLimits = (s: RetentionSettings) =>
  Boolean(s.days || s.quiet_days || s.max_size || s.min_free || Object.keys(s.camera_days).length);

function sameDraft(a: Draft, b: Draft): boolean {
  if (a.enabled !== b.enabled || a.days !== b.days || a.quiet !== b.quiet || a.max !== b.max || a.free !== b.free) {
    return false;
  }
  const names = new Set([...Object.keys(a.cameraDays), ...Object.keys(b.cameraDays)]);
  for (const name of names) {
    if ((a.cameraDays[name] ?? null) !== (b.cameraDays[name] ?? null)) return false;
  }
  return true;
}

export function describePreview(p: RetentionPreview) {
  if (!p.recordings) return "";
  const until = p.until ? `, up to ${dayLabel(p.until)},` : "";
  return `${p.recordings.toLocaleString()} ${p.recordings === 1 ? "recording" : "recordings"} (${sizeLabel(p.bytes)})${until}`;
}

export default function RetentionCard({ data }: { data: RetentionData }) {
  // A standalone node returns [] (older backends returned null); tolerate a
  // missing list defensively instead of iterating it.
  const cameras = useMemo(() => (Array.isArray(data.cameras) ? data.cameras : []), [data.cameras]);
  const { storage } = data;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(data.settings, cameras));
  const [saved, setSaved] = useState<RetentionSettings>(data.settings);
  const [feedback, setFeedback] = useState<Feedback>();
  const [preview, setPreview] = useState<{ text: string; deletes: boolean }>({ text: "", deletes: false });
  const [nonce, setNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pending, setPending] = useState<RetentionSettings>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  useUnsavedChanges("retention", !sameDraft(draft, draftFrom(saved, cameras)));

  // Reset the form only when the saved settings really changed (a reload
  // with the same values, e.g. after saving another card, keeps the draft).
  const savedSnapshot = JSON.stringify({ settings: data.settings, cameras });
  const lastSaved = useRef(savedSnapshot);
  useEffect(() => {
    if (savedSnapshot === lastSaved.current) return;
    lastSaved.current = savedSnapshot;
    setDraft(draftFrom(data.settings, cameras));
    setSaved(data.settings);
    setFeedback(undefined);
  }, [savedSnapshot, data.settings, cameras]);

  // Live preview, debounced like the static page, always evaluated as if
  // deletion were enabled.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      let s: RetentionSettings;
      try {
        s = readDraft(draft, cameras);
      } catch (e) {
        if (!cancelled) setPreview({ text: (e as Error).message, deletes: false });
        return;
      }
      if (!hasLimits(s)) {
        if (!cancelled) {
          setPreview({ text: s.enabled ? "Set at least one limit to delete old video." : "Nothing is deleted.", deletes: false });
        }
        return;
      }
      try {
        const p = await request<RetentionPreview>("/api/aerie/retention/preview", "POST", { ...s, enabled: false });
        if (cancelled) return;
        const now = describePreview(p);
        const text = s.enabled
          ? now
            ? `${now} would be deleted now.`
            : "No video is old enough to delete yet."
          : `Deletion is off. ${now ? `With it on, ${now} would be deleted now.` : "With it on, nothing would be deleted yet."}`;
        setPreview({ text, deletes: s.enabled && p.recordings > 0 });
      } catch (e) {
        if (!cancelled) setPreview({ text: (e as Error).message, deletes: false });
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, cameras, nonce]);

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setFeedback(undefined);
  };

  const store = async (s: RetentionSettings) => {
    setFeedback(undefined);
    setSaving(true);
    try {
      await request("/api/aerie/retention", "PUT", { settings: s, confirmed: s.enabled });
      setSaved(s);
      setFeedback({
        kind: "ok",
        text: s.enabled ? "Saved. Old video is deleted within about five minutes." : "Saved. Nothing will be deleted.",
      });
      setNonce((n) => n + 1);
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    if (saving || checking) return;
    setFeedback(undefined);
    let s: RetentionSettings;
    try {
      s = readDraft(draft, cameras);
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
      return;
    }
    if (!s.enabled) {
      await store(s);
      return;
    }
    setChecking(true);
    try {
      const p = await request<RetentionPreview>("/api/aerie/retention/preview", "POST", s);
      setPending(s);
      const now = describePreview(p);
      setConfirmText(now ? `${now} will be deleted within about five minutes.` : "No video is old enough yet, so nothing is deleted right away.");
      setConfirmOpen(true);
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setChecking(false);
    }
  };

  const submitForm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submit();
  };

  const confirm = async () => {
    const s = pending;
    setConfirmOpen(false);
    if (s) await store(s);
  };

  const busy = saving || checking;
  const hasTotal = (storage.quota_total ?? 0) > 0;
  const showFree = hasTotal || saved.min_free > 0;

  return (
    <Card className="settings-section-card" title="How long video is kept">
      <form onSubmit={submitForm} noValidate>
        <div className="setting-row">
        <div className="setting-copy">
          <div className="setting-title">
            <label htmlFor="retention-enabled" className="setting-label">
              Delete old video automatically
            </label>
          </div>
          <span className="setting-help">Removes old video by itself, oldest first. Deleted video cannot be recovered.</span>
          <span className="setting-why">While off, nothing is ever removed and the limits below only show what they would do. Storage keeps filling until uploads fail.</span>
        </div>
        <div className="setting-control">
          <Switch
            id="retention-enabled"
            aria-label="Delete old video automatically"
            checked={draft.enabled}
            onChange={(on) => update({ enabled: on })}
          />
        </div>
      </div>

      <SettingRow
        id="retention-days"
        label="Keep video for"
        help="Video older than this is deleted. Empty for no age limit."
        why="Space needed is about the daily amount times this number. A size or free space limit can delete video earlier."
      >
        <NumberField
          id="retention-days"
          ariaLabel="Keep video for"
          value={draft.days}
          onChange={(v) => update({ days: v })}
          min={1}
          unit="days"
        />
      </SettingRow>

      <SettingRow
        id="retention-quiet"
        label="Keep video without motion"
        help="Video in which nothing moved goes sooner. Empty to keep it as long as the rest."
        why="Saves the most space on quiet cameras. Needs motion detection; video that was not checked is kept."
      >
        <NumberField
          id="retention-quiet"
          ariaLabel="Keep video without motion"
          value={draft.quiet}
          onChange={(v) => update({ quiet: v })}
          min={1}
          unit="days"
        />
      </SettingRow>

      <SettingRow
        id="retention-max"
        label="Use at most"
        help="A cap on all recordings together. Empty for no limit."
        why="When it is reached the oldest video goes, even if it is younger than the days above. The last hour is always kept."
      >
        <NumberField
          id="retention-max"
          ariaLabel="Use at most"
          value={draft.max}
          onChange={(v) => update({ max: v })}
          min={1}
          unit="GB"
        />
      </SettingRow>

      {showFree && (
        <SettingRow
          id="retention-free"
          label="Always leave free"
          help="Space to leave in the whole disk or account, including other files."
          why="Works like the size limit, but follows what everything else there uses."
        >
          <NumberField
            id="retention-free"
            ariaLabel="Always leave free"
            value={draft.free}
            onChange={(v) => update({ free: v })}
            min={1}
            unit="GB"
          />
        </SettingRow>
      )}

      <div className="retention-subhead">
        <Typography.Title level={5} style={{ margin: 0 }}>
          Different periods for some cameras
        </Typography.Title>
        <p className="settings-section-intro" style={{ margin: "2px 0 0" }}>
          Empty uses the period above.
        </p>
      </div>

      {cameras.length === 0 ? (
        <Typography.Text type="secondary">No cameras are configured.</Typography.Text>
      ) : (
        cameras.map((name) => (
          <SettingRow key={name} id={`camera-${name}`} label={name}>
            <NumberField
              id={`camera-${name}`}
              ariaLabel={`Days for ${name}`}
              value={draft.cameraDays[name] ?? null}
              onChange={(v) => update({ cameraDays: { ...draft.cameraDays, [name]: v } })}
              min={1}
              unit="days"
            />
          </SettingRow>
        ))
      )}

        <EffectBox text={preview.text} deletes={preview.deletes} />
        <FeedbackAlert feedback={feedback} />

        <div className="settings-actions">
          <Button type="primary" htmlType="submit" loading={busy} disabled={busy}>
            Save
          </Button>
        </div>
      </form>

      <Modal
        open={confirmOpen}
        title="Delete old video permanently?"
        onCancel={() => setConfirmOpen(false)}
        footer={[
          <Button key="cancel" htmlType="button" onClick={() => setConfirmOpen(false)} disabled={saving}>
            Cancel
          </Button>,
          <Button key="go" htmlType="button" danger type="primary" loading={saving} onClick={() => void confirm()}>
            {saved.enabled ? "Save and keep deleting" : "Turn on deletion"}
          </Button>,
        ]}
      >
        <p style={{ marginTop: 0 }}>{confirmText}</p>
        <p className="modal-note">This carries on by itself as video gets older. The last hour is never deleted to make space.</p>
      </Modal>
    </Card>
  );
}

export function RetentionUnavailable({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const retryable = error.status === 503;
  const unsupported = error.status === 501;
  const description = retryable
    ? "The archive is still listing recordings. This card will try again in a few seconds."
    : unsupported
      ? "Retention needs a storage Aerie can list and delete from: Google Drive, S3 or a local disk. Switch storage above to set how long video is kept."
      : undefined;
  return (
    <Card className="settings-section-card" title="How long video is kept">
      <Alert
        type={unsupported ? "warning" : retryable ? "info" : "error"}
        showIcon
        title={error.message}
        description={description}
        action={
          onRetry && !unsupported ? (
            <Button size="small" htmlType="button" onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      />
    </Card>
  );
}

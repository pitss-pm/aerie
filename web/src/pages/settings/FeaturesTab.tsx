// Features tab: optional work (motion, detection, events) that can be
// switched off to save processor time.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Card, Switch } from "antd";
import { request } from "./api";
import { useFilesDraft, useRecDraft } from "./drafts";
import TogetherSummary from "./TogetherSummary";
import { FeedbackAlert } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, SettingsData } from "./types";

type Draft = { motion: boolean; detection: boolean; events: boolean };

const draftFrom = (settings: SettingsData): Draft => {
  const extras = settings.extras ?? {};
  return { motion: extras.motion !== false, detection: extras.detection !== false, events: extras.events !== false };
};

export default function FeaturesTab({
  settings,
  onSaved,
}: {
  settings: SettingsData;
  onSaved: () => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(settings));
  const [feedback, setFeedback] = useState<Feedback>();
  const [saving, setSaving] = useState(false);
  const [files] = useFilesDraft(settings);
  const [rec] = useRecDraft(settings);

  // Reset only when the saved extras values changed; reloading fresh objects
  // after saving a sibling card keeps an unsaved draft here.
  const savedSnapshot = JSON.stringify(draftFrom(settings));
  const lastSaved = useRef(savedSnapshot);
  useEffect(() => {
    if (savedSnapshot === lastSaved.current) return;
    lastSaved.current = savedSnapshot;
    setDraft(draftFrom(settings));
  }, [savedSnapshot, settings]);

  const saved = draftFrom(settings);
  useUnsavedChanges(
    "features",
    draft.motion !== saved.motion || draft.detection !== saved.detection || draft.events !== saved.events,
  );

  const update = (key: keyof Draft, value: boolean) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFeedback(undefined);
  };

  const save = async () => {
    if (saving) return;
    setFeedback({ kind: "info", text: "Saving…" });
    setSaving(true);
    try {
      await request("/api/aerie/settings/extras", "PUT", draft);
      await onSaved();
      setFeedback({ kind: "ok", text: "Saved." + (draft.motion ? "" : " Cameras reconnect without motion analysis.") });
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
    <>
      <TogetherSummary
        settings={settings}
        segment={rec.segment}
        hot={rec.hot}
        minSize={files.minSize}
        maxWait={files.maxWait}
      />
      <Card className="settings-section-card" title="Work that can be switched off">
        <form onSubmit={submit} noValidate>
          <p className="settings-section-intro">Off saves processor time and keeps the device cooler. Recording and uploads carry on.</p>

          <div className="setting-row">
            <div className="setting-copy">
              <div className="setting-title">
                <label htmlFor="feat-motion" className="setting-label">
                  Analyse video for motion
                </label>
              </div>
              <span className="setting-help">Finds what moves, to trigger detection and show it in the live view and timeline.</span>
              <span className="setting-why">Runs ffmpeg on every camera and is the heaviest of these. Without it there are no events.</span>
            </div>
            <div className="setting-control">
              <Switch
                id="feat-motion"
                aria-label="Analyse video for motion"
                checked={draft.motion}
                onChange={(on) => update("motion", on)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-copy">
              <div className="setting-title">
                <label htmlFor="feat-detection" className="setting-label">
                  Follow what moves
                </label>
              </div>
              <span className="setting-help">Matches motion from picture to picture and gives each object a track.</span>
              <span className="setting-why">Cheap by itself. A detection model, when one is set up, is the costly part.</span>
            </div>
            <div className="setting-control">
              <Switch
                id="feat-detection"
                aria-label="Follow what moves"
                checked={draft.detection}
                onChange={(on) => update("detection", on)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-copy">
              <div className="setting-title">
                <label htmlFor="feat-events" className="setting-label">
                  Keep events
                </label>
              </div>
              <span className="setting-help">Saves each tracked object with its score, box and picture, for the events API and UI.</span>
              <span className="setting-why">Off still records video; only the event list and its pictures are dropped.</span>
            </div>
            <div className="setting-control">
              <Switch
                id="feat-events"
                aria-label="Keep events"
                checked={draft.events}
                onChange={(on) => update("events", on)}
                disabled={saving}
              />
            </div>
          </div>

          {!draft.motion && (
            <Alert
              type="warning"
              showIcon
              title="Cameras reconnect without motion analysis."
              description="While motion analysis is off there are no new events and the live view and timeline show no motion."
              style={{ marginTop: 12 }}
            />
          )}

          <FeedbackAlert feedback={feedback} />

          <div className="settings-actions">
            <Button type="primary" htmlType="submit" loading={saving} disabled={saving}>
              Save
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

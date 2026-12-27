// Email alerts: who is told when uploads fail or video is lost, and the mail
// server that sends it.

import { useState, type FormEvent } from "react";
import { Button, Card, Input, Space } from "antd";
import { request } from "./api";
import { FeedbackAlert, NumberField, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { AlertSettings, Feedback, SettingsData } from "./types";

const EMPTY: AlertSettings = { email: "", host: "", port: 465, username: "", from: "", ca: "", after: 300 };

type Draft = Omit<AlertSettings, "has_password" | "port" | "after"> & {
  port: number | null;
  minutes: number | null;
  password: string;
};

const draftFrom = (a: AlertSettings): Draft => ({
  email: a.email,
  host: a.host,
  port: a.port,
  username: a.username,
  from: a.from,
  ca: a.ca,
  minutes: Math.round(a.after / 60),
  password: "",
});

const TEXT_FIELDS = [
  { key: "email", label: "Admin email", help: "Who is told. Empty switches alerts off." },
  { key: "host", label: "Mail server", help: "Its name or address." },
  { key: "username", label: "Mail user", help: "Empty if the server needs no sign in." },
  { key: "from", label: "Sender", help: "Empty to use the mail user." },
] as const;

export default function AlertsCard({
  settings,
  onSaved,
}: {
  settings: SettingsData;
  onSaved?: () => Promise<unknown>;
}) {
  const saved = settings.alerts ?? EMPTY;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(saved));
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<"save" | "test">();
  useUnsavedChanges("alerts", JSON.stringify(draft) !== JSON.stringify(draftFrom(saved)));

  const change = (part: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...part }));
    setFeedback(undefined);
  };

  const send = async (action: "save" | "test") => {
    if (busy) return;
    const { minutes, port, ...rest } = draft;
    const body = { ...rest, port: port ?? 465, after: (minutes ?? 5) * 60 };
    setBusy(action);
    setFeedback({ kind: "info", text: action === "save" ? "Saving…" : "Sending…" });
    try {
      if (action === "save") {
        await request("/api/aerie/settings/alerts", "PUT", body);
        await onSaved?.();
        setDraft((d) => ({ ...d, password: "" }));
        setFeedback({ kind: "ok", text: "Saved." });
      } else {
        await request("/api/aerie/settings/alerts/test", "POST", body);
        setFeedback({ kind: "ok", text: "Test email sent." });
      }
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void send("save");
  };

  return (
    <Card className="settings-section-card" title="Email alerts">
      <form onSubmit={submit} noValidate>
        <p className="settings-section-intro">
          An email is sent when uploads keep failing, when video is lost, and when uploads work again.
        </p>
        {TEXT_FIELDS.map((f) => (
          <SettingRow key={f.key} id={`alert-${f.key}`} label={f.label} help={f.help}>
            <Input
              id={`alert-${f.key}`}
              value={draft[f.key]}
              onChange={(e) => change({ [f.key]: e.target.value })}
              style={{ maxWidth: 320 }}
            />
          </SettingRow>
        ))}
        <SettingRow
          id="alert-password"
          label="Mail password"
          help={saved.has_password ? "One is stored. Empty keeps it." : "Of the mail user."}
        >
          <Input.Password
            id="alert-password"
            autoComplete="new-password"
            value={draft.password}
            onChange={(e) => change({ password: e.target.value })}
            style={{ maxWidth: 320 }}
          />
        </SettingRow>
        <SettingRow id="alert-port" label="Port" help="465 uses TLS; other ports use STARTTLS.">
          <NumberField
            id="alert-port"
            ariaLabel="Port"
            value={draft.port}
            onChange={(v) => change({ port: v })}
            min={1}
            max={65535}
          />
        </SettingRow>
        <SettingRow id="alert-minutes" label="Email after" help="How long uploads must fail first.">
          <NumberField
            id="alert-minutes"
            ariaLabel="Email after"
            value={draft.minutes}
            onChange={(v) => change({ minutes: v })}
            min={1}
            max={1440}
            unit="minutes"
          />
        </SettingRow>
        <SettingRow
          id="alert-ca"
          label="Server certificate"
          help="Only for a server that signs its own: its certificate in PEM form."
        >
          <Input.TextArea id="alert-ca" rows={3} value={draft.ca} onChange={(e) => change({ ca: e.target.value })} />
        </SettingRow>
        <FeedbackAlert feedback={feedback} />
        <div className="settings-actions">
          <Space>
            <Button onClick={() => void send("test")} loading={busy === "test"} disabled={!!busy}>
              Send test email
            </Button>
            <Button type="primary" htmlType="submit" loading={busy === "save"} disabled={!!busy}>
              Save alerts
            </Button>
          </Space>
        </div>
      </form>
    </Card>
  );
}

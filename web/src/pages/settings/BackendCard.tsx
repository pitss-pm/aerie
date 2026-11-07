// Storage backend card: usage summary, backend select, the fields the chosen
// backend needs, Test and save, and the switch-storage confirmation.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Card, Input, Modal, Progress, Select, Switch } from "antd";
import { request } from "./api";
import { dayLabel, sizeLabel } from "./format";
import { FIELDS, KINDS, NAMES, formFor, initialFields, kindNote, type FieldValues } from "./storageFields";
import { FeedbackAlert, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { Feedback, RetentionData, SettingsData } from "./types";

function UsageBlock({ retention, storageType }: { retention: RetentionData; storageType: string }) {
  const { storage } = retention;
  const total = storage.quota_total || 0;
  const used = storage.quota_used || 0;
  const percent = total ? Math.min(100, (used / total) * 100) : 0;
  const cameras = Object.values(storage.cameras ?? {});
  const oldest = cameras
    .map((c) => c.oldest)
    .filter(Boolean)
    .sort()[0];

  return (
    <div className="usage-block">
      {total > 0 && (
        <Progress
          className="usage-bar"
          percent={Number(percent.toFixed(1))}
          showInfo={false}
          aria-label="Storage quota used"
          style={{ maxWidth: 520 }}
        />
      )}
      <p className="usage-line">
        {storage.recordings.toLocaleString()} {storage.recordings === 1 ? "recording" : "recordings"}, {sizeLabel(storage.bytes)}
        {total ? ` · ${sizeLabel(used)} of ${sizeLabel(total)} used ${storageType === "disk" ? "on the disk" : "in the account"}` : ""}
      </p>
      {oldest && <p className="usage-sub">Oldest video: {dayLabel(oldest)}</p>}
    </div>
  );
}

export default function BackendCard({
  settings,
  retention,
  onSaved,
}: {
  settings: SettingsData;
  retention?: RetentionData;
  onSaved: () => Promise<unknown>;
}) {
  const [kind, setKind] = useState(settings.storage);
  const [fields, setFields] = useState<FieldValues>(() => initialFields(settings, settings.storage));
  const [feedback, setFeedback] = useState<Feedback>();
  const [missing, setMissing] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Record<string, unknown>>();
  const [switchOpen, setSwitchOpen] = useState(false);
  const [switchText, setSwitchText] = useState("");

  // Reset the form only when the saved storage data really changed, so
  // saving another card (which reloads fresh settings objects) keeps the
  // backend draft the user typed.
  const savedSnapshot = JSON.stringify({
    storage: settings.storage,
    kinds: settings.kinds,
    disks: settings.disks,
    mesh: settings.mesh,
  });
  const lastSaved = useRef(savedSnapshot);
  useEffect(() => {
    if (savedSnapshot === lastSaved.current) return;
    lastSaved.current = savedSnapshot;
    setKind(settings.storage);
    setFields(initialFields(settings, settings.storage));
    setMissing(undefined);
  }, [savedSnapshot, settings]);

  const changeKind = (next: string) => {
    setKind(next);
    setFields(initialFields(settings, next));
    setFeedback(undefined);
    setMissing(undefined);
  };

  const specs = FIELDS[kind];
  const old = formFor(settings, kind);
  const has = old?.has ?? [];
  const note = kindNote(settings, kind);
  const kindOptions = KINDS.map((k) => ({ value: k, label: NAMES[k] }));
  if (!NAMES[settings.storage]) {
    kindOptions.push({ value: settings.storage, label: "Set in the configuration file" });
  }
  const disabled = saving || !specs || (kind === "disk" && (!settings.disks.length || settings.mesh));
  const initial = initialFields(settings, kind);
  const dirty =
    kind !== settings.storage ||
    (specs ?? []).some(([name, , how = ""]) =>
      how === "check"
        ? Boolean(fields[name]) !== Boolean(initial[name])
        : String(fields[name] ?? "") !== String(initial[name] ?? ""),
    );
  useUnsavedChanges("backend", dirty);

  const apply = async (next: Record<string, unknown>) => {
    setSwitchOpen(false);
    setFeedback({ kind: "info", text: "Testing the storage…" });
    setSaving(true);
    try {
      await request("/api/aerie/settings/storage", "PUT", next);
      await onSaved();
      setFeedback({ kind: "ok", text: "Saved. It works." });
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    if (!specs || saving || (kind === "disk" && (!settings.disks.length || settings.mesh))) return;
    const next: Record<string, unknown> = { type: kind, prefix: old?.prefix ?? "" };
    for (const [name, label, how = ""] of specs) {
      const raw = fields[name];
      const value = how === "check" ? Boolean(raw) : String(raw ?? "").trim();
      if (value) next[name] = value;
      if (!value && !how.includes("optional") && how !== "check" && !has.includes(name)) {
        setMissing(name);
        setFeedback({ kind: "error", text: `Fill in: ${label}` });
        document.getElementById(`f-${name}`)?.focus();
        return;
      }
    }
    setMissing(undefined);
    if (kind === settings.storage && kind !== "disk") {
      void apply(next);
      return;
    }
    if (kind === settings.storage && next.path === old?.path) {
      void apply(next);
      return;
    }
    setPending(next);
    setSwitchText(
      `New video goes to ${NAMES[kind]}${next.path ? ` (${String(next.path)})` : ""}. What is stored in ${
        NAMES[settings.storage] || "the old storage"
      } stays there, but History does not show it until you switch back.`,
    );
    setSwitchOpen(true);
  };

  const submitForm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    submit();
  };

  const editField = (name: string, value: string | boolean) => {
    setFields((f) => ({ ...f, [name]: value }));
    if (missing === name) setMissing(undefined);
  };

  return (
    <Card className="settings-section-card" title="Where recordings are stored">
      <form onSubmit={submitForm} noValidate>
        {retention && <UsageBlock retention={retention} storageType={settings.storage} />}

        <SettingRow
          id="storage-kind"
          label="Storage"
          help="Where recordings go."
          why="Only Google Drive, S3 and a disk can be played back and cleaned up by Aerie. Recordings stay where they are when you switch."
        >
          <Select
            id="storage-kind"
            aria-label="Storage"
            value={kind}
            onChange={changeKind}
            options={kindOptions}
            style={{ width: "min(320px, 100%)" }}
          />
        </SettingRow>

        {specs?.map(([name, label, how = ""]) => {
          const id = `f-${name}`;
          const optional = how.includes("optional");
          const invalid = missing === name;
          if (how === "disk") {
            return (
              <SettingRow key={name} id={id} label={label}>
                <Select
                  id={id}
                  aria-label={label}
                  aria-invalid={invalid || undefined}
                  value={(fields[name] as string) || undefined}
                  onChange={(v) => editField(name, v)}
                  placeholder={settings.disks.length ? "Choose a disk" : "No disks available"}
                  status={invalid ? "error" : undefined}
                  style={{ width: "min(440px, 100%)" }}
                  options={settings.disks.map((d) => ({
                    value: d.path,
                    label: d.error ? `${d.path} (${d.error})` : `${d.path} (${sizeLabel(d.free)} free of ${sizeLabel(d.total)})`,
                    disabled: !!d.error,
                  }))}
                />
              </SettingRow>
            );
          }
          if (how === "check") {
            return (
              <SettingRow key={name} id={id} label={label}>
                <Switch
                  id={id}
                  aria-label={label}
                  aria-invalid={invalid || undefined}
                  checked={!!fields[name]}
                  onChange={(on) => editField(name, on)}
                />
              </SettingRow>
            );
          }
          const secret = how.includes("secret");
          const savedSecret = has.includes(name);
          const status = invalid ? "error" : undefined;
          const value = String(fields[name] ?? "");
          const change = (v: string) => editField(name, v);
          return (
            <SettingRow key={name} id={id} label={label} optional={optional}>
              {secret ? (
                <Input.Password
                  id={id}
                  value={value}
                  onChange={(e) => change(e.target.value)}
                  placeholder={savedSecret ? "Saved, leave empty to keep" : ""}
                  autoComplete="new-password"
                  status={status}
                  aria-invalid={invalid || undefined}
                  style={{ width: "min(440px, 100%)" }}
                />
              ) : (
                <Input
                  id={id}
                  value={value}
                  onChange={(e) => change(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  status={status}
                  aria-invalid={invalid || undefined}
                  style={{ width: "min(440px, 100%)" }}
                />
              )}
            </SettingRow>
          );
        })}

        {note && <Alert className="backend-kind-note" type={note.type} showIcon title={note.text} />}

        <FeedbackAlert feedback={feedback} />

        <div className="settings-actions">
          <Button type="primary" htmlType="submit" loading={saving} disabled={disabled}>
            Test and save
          </Button>
        </div>
      </form>

      <Modal
        open={switchOpen}
        title="Change where video is stored?"
        onCancel={() => setSwitchOpen(false)}
        footer={[
          <Button key="cancel" htmlType="button" onClick={() => setSwitchOpen(false)} disabled={saving}>
            Cancel
          </Button>,
          <Button key="change" htmlType="button" type="primary" loading={saving} onClick={() => pending && void apply(pending)}>
            Change storage
          </Button>,
        ]}
      >
        <p style={{ marginTop: 0 }}>{switchText}</p>
      </Modal>
    </Card>
  );
}

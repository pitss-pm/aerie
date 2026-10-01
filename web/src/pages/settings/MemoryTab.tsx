// Memory tab: the memory budget for video, recording length and hot window,
// per-camera overrides, and a live summary of what the settings add up to.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Card, Progress, Select, Table, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { request } from "./api";
import { recDraftFrom, useFilesDraft, useRecDraft } from "./drafts";
import { MB, sizeLabel } from "./format";
import TogetherSummary from "./TogetherSummary";
import { FeedbackAlert, NumberField, SectionHint, SettingRow } from "./ui";
import { useUnsavedChanges } from "./unsaved";
import type { CameraUse, Feedback, SettingsData } from "./types";

type MemDraft = { min: number | null; max: number | null; percent: number | null; chunk: number };
type CamRow = { keep: number | null; limit: number | null };

const memFrom = (settings: SettingsData): MemDraft => ({
  min: Math.round(settings.memory.min / MB),
  max: settings.memory.max ? Math.round(settings.memory.max / MB) : null,
  percent: settings.memory.percent,
  chunk: settings.memory.chunk,
});

const rowsFrom = (settings: SettingsData): Record<string, CamRow> => {
  const out: Record<string, CamRow> = {};
  for (const c of settings.cameras) {
    out[c.name] = {
      keep: Math.round(c.hot_window),
      limit: c.max_pending ? Math.round(c.max_pending / MB) : null,
    };
  }
  return out;
};

const CHUNK_KB = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];

export function needText(settings: SettingsData, segment: number | null, hot: number | null): string {
  const secs = (hot ?? 0) + (segment ?? 0);
  const rate = settings.system.rate;
  if (!rate) return "";
  const want = rate * secs;
  const have = settings.system.budget;
  return (
    `The cameras send ${(rate / 1e6).toFixed(1)} MB a second, so ${secs} seconds need about ${sizeLabel(want)}. ` +
    (want > have
      ? `Only ${sizeLabel(have)} is available for video, so about ${Math.round(have / rate / 60)} minutes are kept. Allow more memory above to keep it all.`
      : "The rest is kept for times when uploads are slow.")
  );
}

export default function MemoryTab({
  settings,
  onSaved,
}: {
  settings: SettingsData;
  onSaved: () => Promise<unknown>;
}) {
  const [mem, setMem] = useState<MemDraft>(() => memFrom(settings));
  const [rec, setRec] = useRecDraft(settings);
  const [files] = useFilesDraft(settings);
  const [rows, setRows] = useState<Record<string, CamRow>>(() => rowsFrom(settings));
  const [memFeedback, setMemFeedback] = useState<Feedback>();
  const [recFeedback, setRecFeedback] = useState<Feedback>();
  const [camFeedback, setCamFeedback] = useState<Feedback>();
  const [memSaving, setMemSaving] = useState(false);
  const [recSaving, setRecSaving] = useState(false);
  const [camSaving, setCamSaving] = useState(false);

  // Reset the memory form and per-camera rows only when their saved values
  // really changed. Reloading the same objects after saving another card
  // keeps the drafts typed here.
  const memSnapshot = JSON.stringify(memFrom(settings));
  const lastMem = useRef(memSnapshot);
  useEffect(() => {
    if (memSnapshot === lastMem.current) return;
    lastMem.current = memSnapshot;
    setMem(memFrom(settings));
  }, [memSnapshot, settings]);
  const rowsSnapshot = JSON.stringify(rowsFrom(settings));
  const lastRows = useRef(rowsSnapshot);
  useEffect(() => {
    if (rowsSnapshot === lastRows.current) return;
    lastRows.current = rowsSnapshot;
    setRows(rowsFrom(settings));
  }, [rowsSnapshot, settings]);

  const savedMem = memFrom(settings);
  const savedRec = recDraftFrom(settings);
  const savedRows = rowsFrom(settings);
  useUnsavedChanges(
    "memory-limits",
    mem.min !== savedMem.min || mem.max !== savedMem.max || mem.percent !== savedMem.percent || mem.chunk !== savedMem.chunk,
  );
  useUnsavedChanges("recording", rec.segment !== savedRec.segment || rec.hot !== savedRec.hot);
  useUnsavedChanges(
    "memory-cameras",
    settings.cameras.some((c) => {
      const row = rows[c.name];
      const savedRow = savedRows[c.name];
      return !row || !savedRow || row.keep !== savedRow.keep || row.limit !== savedRow.limit;
    }),
  );

  const system = settings.system;
  const usedPercent = Math.min(100, (system.used / Math.max(system.budget, 1)) * 100);
  const waiting = (settings.cameras || []).reduce((n, c) => n + (c.pending || 0), 0);
  const usageText =
    `${Math.round(system.used / MB)} MB of ${Math.round(system.budget / MB)} MB in use` +
    (waiting ? ` · ${sizeLabel(waiting)} waiting to upload` : "") +
    (system.total
      ? ` · ${(system.total / 1024 / MB).toFixed(1)} GB in the system, ${(system.available / 1024 / MB).toFixed(1)} GB free`
      : "");
  const need = needText(settings, rec.segment, rec.hot);

  const currentKB = settings.memory.chunk / 1024;
  const sizes = CHUNK_KB.includes(currentKB) ? CHUNK_KB : [...CHUNK_KB, currentKB].sort((a, b) => a - b);
  const chunkOptions = sizes.map((k) => ({ value: k * 1024, label: k >= 1024 ? `${k / 1024} MB` : `${k} KB` }));

  const saveMemory = async () => {
    if (memSaving) return;
    setMemFeedback(undefined);
    if (mem.min === null || !Number.isInteger(mem.min) || mem.min < 16) {
      setMemFeedback({ kind: "error", text: "Always allow must be a whole number of at least 16 MB." });
      return;
    }
    let max = 0;
    if (mem.max !== null) {
      if (!Number.isInteger(mem.max) || mem.max < 32) {
        setMemFeedback({ kind: "error", text: "Never more than must be a whole number of at least 32 MB, or empty." });
        return;
      }
      max = mem.max;
    }
    if (mem.percent === null || !Number.isInteger(mem.percent) || mem.percent < 1 || mem.percent > 95) {
      setMemFeedback({ kind: "error", text: "Share of free memory must be a whole number between 1 and 95." });
      return;
    }
    setMemFeedback({ kind: "info", text: "Saving…" });
    setMemSaving(true);
    try {
      await request("/api/aerie/settings/memory", "PUT", {
        min: Math.round(mem.min) * MB,
        max: max ? Math.round(max) * MB : 0,
        percent: mem.percent,
        chunk: mem.chunk,
      });
      await onSaved();
      setMemFeedback({ kind: "ok", text: "Saved and in use." });
    } catch (e) {
      setMemFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setMemSaving(false);
    }
  };

  const saveRecording = async () => {
    if (recSaving) return;
    setRecFeedback(undefined);
    if (rec.segment === null || !Number.isInteger(rec.segment) || rec.segment < 2 || rec.segment > 600) {
      setRecFeedback({ kind: "error", text: "Length of one recording must be a whole number between 2 and 600 seconds." });
      return;
    }
    if (rec.hot === null || !Number.isInteger(rec.hot) || rec.hot < 1 || rec.hot > 604800) {
      setRecFeedback({ kind: "error", text: "Keep in memory must be a whole number between 1 and 604800 seconds." });
      return;
    }
    setRecFeedback({ kind: "info", text: "Saving…" });
    setRecSaving(true);
    try {
      await request("/api/aerie/settings/recording", "PUT", { segment: rec.segment, hot_window: rec.hot });
      await onSaved();
      setRecFeedback({ kind: "ok", text: "Saved. The cameras are reconnecting." });
    } catch (e) {
      setRecFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setRecSaving(false);
    }
  };

  // The backend rule (internal/node/settings.go) is max(1 MB, 2 × smallest
  // file). Use the live smallest-file draft so validation follows the copy.
  const smallestMB = Math.max(1, 2 * (files.minSize ?? 0));

  const saveCameras = async () => {
    if (camSaving) return;
    setCamFeedback(undefined);
    const changed: { name: string; hot_window: number; max_pending: number }[] = [];
    for (const c of settings.cameras) {
      const row = rows[c.name] ?? { keep: null, limit: null };
      if (row.keep === null || !Number.isInteger(row.keep) || row.keep < 1 || row.keep > 604800) {
        setCamFeedback({
          kind: "error",
          text: `Seconds to keep for ${c.name} must be a whole number between 1 and 604800 seconds.`,
        });
        return;
      }
      let maxPending = 0;
      if (row.limit !== null) {
        if (!Number.isInteger(row.limit) || row.limit < smallestMB) {
          setCamFeedback({
            kind: "error",
            text: `Limit in MB for ${c.name} must be a whole number of at least ${smallestMB}, or empty.`,
          });
          return;
        }
        maxPending = Math.round(row.limit) * MB;
      }
      const oldHot = Math.round(c.hot_window);
      const oldMax = Math.round(c.max_pending / MB) * MB;
      if (row.keep !== oldHot || maxPending !== oldMax) {
        changed.push({ name: c.name, hot_window: row.keep, max_pending: maxPending });
      }
    }
    if (!changed.length) {
      setCamFeedback({ kind: "info", text: "Nothing changed." });
      return;
    }
    setCamFeedback({ kind: "info", text: "Saving…" });
    setCamSaving(true);
    try {
      await request("/api/aerie/settings/cameras", "PUT", changed);
      await onSaved();
      setCamFeedback({ kind: "ok", text: "Saved." });
    } catch (e) {
      setCamFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setCamSaving(false);
    }
  };

  const submitWith = (fn: () => Promise<void>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void fn();
  };

  const columns: ColumnsType<CameraUse> = [
    { title: "Camera", dataIndex: "name", render: (name: string) => <Typography.Text strong>{name}</Typography.Text> },
    {
      title: "In use now",
      key: "memory",
      render: (_, c) => (c.here ? sizeLabel(c.memory) : settings.mesh ? "On another device" : "Reconnecting"),
    },
    {
      title: "Waiting to upload",
      key: "pending",
      render: (_, c) =>
        c.here ? (c.pending ? `${sizeLabel(c.pending)} in ${c.pending_segments || 1} recordings` : "Nothing") : "–",
    },
    {
      title: "Keep (seconds)",
      key: "keep",
      render: (_, c) => (
        <NumberField
          ariaLabel={`Seconds to keep for ${c.name}`}
          value={rows[c.name]?.keep ?? null}
          onChange={(v) =>
            setRows((r) => ({ ...r, [c.name]: { keep: v, limit: r[c.name]?.limit ?? null } }))
          }
          min={1}
          max={604800}
          width={108}
        />
      ),
    },
    {
      title: "Limit (MB)",
      key: "limit",
      render: (_, c) => (
        <NumberField
          ariaLabel={`Limit in MB for ${c.name}`}
          value={rows[c.name]?.limit ?? null}
          onChange={(v) =>
            setRows((r) => ({ ...r, [c.name]: { keep: r[c.name]?.keep ?? null, limit: v } }))
          }
          min={1}
          width={108}
        />
      ),
    },
  ];

  return (
    <>
      <TogetherSummary
        settings={settings}
        segment={rec.segment}
        hot={rec.hot}
        minSize={files.minSize}
        maxWait={files.maxWait}
      />

      <Card className="settings-section-card" title="Memory for video">
        <form onSubmit={submitWith(saveMemory)} noValidate>
          <Progress
            className="usage-bar"
            percent={Number(usedPercent.toFixed(1))}
            showInfo={false}
            aria-label="Memory used of its budget"
            style={{ maxWidth: 520 }}
          />
          <p className="usage-line">{usageText}</p>
          {need && <p className="usage-sub">{need}</p>}

          <div style={{ marginTop: 12 }}>
            <SettingRow
              id="mem-min"
              label="Always allow"
              help="Video may always use this much."
              why="If the system is short of memory, Aerie still takes this, and reports memory pressure."
            >
              <NumberField
                id="mem-min"
                ariaLabel="Always allow"
                value={mem.min}
                onChange={(v) => {
                  setMem((d) => ({ ...d, min: v }));
                  setMemFeedback(undefined);
                }}
                min={16}
                unit="MB"
              />
            </SettingRow>

            <SettingRow
              id="mem-max"
              label="Never more than"
              help="The most video may use. Empty for no limit."
              why="It decides how far back instant playback reaches, and how long an outage of the storage is survived. It cannot go past the container’s limit."
            >
              <NumberField
                id="mem-max"
                ariaLabel="Never more than"
                value={mem.max}
                onChange={(v) => {
                  setMem((d) => ({ ...d, max: v }));
                  setMemFeedback(undefined);
                }}
                min={32}
                unit="MB"
              />
            </SettingRow>

            <SettingRow
              id="mem-percent"
              label="Share of free memory"
              help="Between the two limits above, take at most this share of the memory that is free."
              why="Higher keeps more video but leaves less for other programs on the server."
            >
              <NumberField
                id="mem-percent"
                ariaLabel="Share of free memory"
                value={mem.percent}
                onChange={(v) => {
                  setMem((d) => ({ ...d, percent: v }));
                  setMemFeedback(undefined);
                }}
                min={1}
                max={95}
                unit="%"
              />
            </SettingRow>

            <SectionHint>Lowering these uploads what is waiting in memory first, so no video is lost to the smaller buffer.</SectionHint>

            <SettingRow
              id="mem-chunk"
              label="Chunk size"
              help="Memory is set aside in steps of this size as video arrives."
              why="Each camera can waste up to one step. Larger steps mean slightly less work, smaller ones waste less; it makes little difference below 4 MB."
            >
              <Select
                id="mem-chunk"
                aria-label="Chunk size"
                value={mem.chunk}
                onChange={(v) => {
                  setMem((d) => ({ ...d, chunk: v }));
                  setMemFeedback(undefined);
                }}
                options={chunkOptions}
                style={{ width: 150 }}
              />
            </SettingRow>
          </div>

          <FeedbackAlert feedback={memFeedback} />
          <div className="settings-actions">
            <Button type="primary" htmlType="submit" loading={memSaving} disabled={memSaving}>
              Save
            </Button>
          </div>
        </form>
      </Card>

      <Card className="settings-section-card" title="Recordings">
        <form onSubmit={submitWith(saveRecording)} noValidate>
          {settings.recording_mixed && (
            <Alert
              type="warning"
              showIcon
              title="Cameras have different settings now. Saving gives all of them these."
              style={{ marginBottom: 12 }}
            />
          )}

          <SettingRow
            id="segment"
            label="Length of one recording"
            help="How long one recording is before the next starts. 2 to 600 seconds."
            why="Longer means fewer files, but video reaches storage later, a crash loses more, motion is marked more coarsely and playback from storage starts later."
          >
            <NumberField
              id="segment"
              ariaLabel="Length of one recording"
              value={rec.segment}
              onChange={(v) => {
                setRec((d) => ({ ...d, segment: v }));
                setRecFeedback(undefined);
              }}
              min={2}
              max={600}
              unit="seconds"
            />
          </SettingRow>

          <SettingRow
            id="hot"
            label="Keep in memory for"
            help="How long uploaded video stays in memory for instant playback. 1 to 604800 seconds (7 days)."
            why="Needs memory: data rate times this. If memory runs out, this shrinks first, before anything not yet uploaded is lost."
          >
            <NumberField
              id="hot"
              ariaLabel="Keep in memory for"
              value={rec.hot}
              onChange={(v) => {
                setRec((d) => ({ ...d, hot: v }));
                setRecFeedback(undefined);
              }}
              min={1}
              max={604800}
              unit="seconds"
            />
          </SettingRow>

          <SectionHint>Cameras reconnect when you save this, which takes a few seconds.</SectionHint>
          <FeedbackAlert feedback={recFeedback} />
          <div className="settings-actions">
            <Button type="primary" htmlType="submit" loading={recSaving} disabled={recSaving}>
              Save
            </Button>
          </div>
        </form>
      </Card>

      <Card className="settings-section-card" title="Memory for each camera">
        <form onSubmit={submitWith(saveCameras)} noValidate>
          <p className="settings-section-intro">
            Keep is how long this camera’s uploaded video stays for instant playback; it replaces the value above (1 to
            604800 seconds). Limit is the most that is held while storage cannot be reached: beyond it the oldest is lost,
            so set it only to stop one camera from crowding out the others. At least 1 MB and twice the smallest file
            ({smallestMB} MB now).
          </p>
          <Table
            rowKey="name"
            size="middle"
            columns={columns}
            dataSource={settings.cameras}
            pagination={false}
            scroll={{ x: 720 }}
          />
          <SectionHint>A camera whose values change reconnects.</SectionHint>
          <FeedbackAlert feedback={camFeedback} />
          <div className="settings-actions">
            <Button type="primary" htmlType="submit" loading={camSaving} disabled={camSaving}>
              Save
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

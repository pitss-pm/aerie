// Cameras tab: current cameras with rename, manual add by URL, automatic
// discovery, manual search, and the cameras found but not yet added.

import { useState } from "react";
import { Alert, Button, Card, Input, Select, Skeleton, Slider, Switch, Tag, Typography } from "antd";
import { EditOutlined, PlusOutlined, SearchOutlined, SyncOutlined } from "@ant-design/icons";
import { request } from "./api";
import OnvifTag from "../../components/OnvifTag";
import { clearAudioCache } from "../../lib/live";
import { capitalize } from "./format";
import { useDiscovery } from "./useDiscovery";
import { FeedbackAlert, SectionHint } from "./ui";
import type { Feedback } from "./types";

const sourceNames = { yaml: "Configuration file", discovered: "Found by searching", manual: "Added by hand" };

const CAMERA_NAME = /^[A-Za-z0-9_-]{1,64}$/;

export default function CamerasTab({ active, onChanged }: { active: boolean; onChanged?: () => void }) {
  const { data, error, loading, refresh } = useDiscovery(active);
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<string>();
  const [editing, setEditing] = useState<{ old: string; value: string }>();
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newLike, setNewLike] = useState<string>();

  const run = async (body: Record<string, unknown>, key: string, success?: string) => {
    setFeedback(undefined);
    setBusy(key);
    try {
      await request("/api/aerie/discovery", "POST", body);
      if (success) setFeedback({ kind: "ok", text: success });
      if (body.action === "add" || body.action === "remove") onChanged?.();
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
      refresh();
    }
  };

  const saveRename = async () => {
    if (!editing) return;
    const old = editing.old;
    const next = editing.value.trim();
    if (!next) {
      setFeedback({ kind: "error", text: "Enter a new camera name." });
      return;
    }
    if (!CAMERA_NAME.test(next)) {
      setFeedback({ kind: "error", text: "Camera name must be 1 to 64 letters, digits, _ or -." });
      return;
    }
    if (next === old) {
      setEditing(undefined);
      return;
    }
    setFeedback(undefined);
    setBusy(`rename:${old}`);
    try {
      await request(`/api/aerie/cameras/${encodeURIComponent(old)}`, "PUT", { name: next });
      setFeedback({ kind: "ok", text: `Renamed to ${next}. New recordings use the new name.` });
      setEditing(undefined);
      refresh();
      onChanged?.();
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  const addManual = async () => {
    const name = newName.trim();
    const url = newUrl.trim();
    if (!CAMERA_NAME.test(name)) {
      setFeedback({ kind: "error", text: "Camera name must be 1 to 64 letters, digits, _ or -." });
      return;
    }
    if (!url) {
      setFeedback({ kind: "error", text: "Enter the camera URL." });
      return;
    }
    setFeedback(undefined);
    setBusy("manual-add");
    try {
      await request("/api/aerie/cameras", "POST", { name, url, like: newLike ?? "" });
      setFeedback({ kind: "ok", text: "Camera added." });
      setNewName("");
      setNewUrl("");
      setNewLike(undefined);
      refresh();
      onChanged?.();
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
    }
  };

  if (!data) {
    return (
      <>
        {error ? (
          <Alert
            type="error"
            showIcon
            title="Cameras cannot be listed"
            description={error}
            action={
              <Button size="small" onClick={refresh}>
                Try again
              </Button>
            }
            style={{ marginBottom: 16 }}
          />
        ) : null}
        <Card>{loading ? <Skeleton active paragraph={{ rows: 3 }} /> : null}</Card>
      </>
    );
  }

  const scanText = data.scanning
    ? "Searching your network…"
    : data.last
      ? `Last searched at ${new Date(data.last).toLocaleTimeString()}.` + (data.found.length ? ` ${data.found.length} found.` : " Nothing new.")
      : "Not searched since the last restart.";
  const scanning = data.scanning || busy === "scan";
  const cameras = data.cameras ?? [];
  const sources = new Map(data.declared?.map((c) => [c.name, c.source]));
  const audio = new Map(data.declared?.map((c) => [c.name, !!c.audio]));
  const declared = new Map(data.declared?.map((c) => [c.name, c]));
  const setSoundDetection = async (name: string, enabled: boolean, level: number) => {
    setFeedback(undefined);
    setBusy(`detect:${name}`);
    try {
      await request(`/api/aerie/cameras/${encodeURIComponent(name)}`, "PUT", { sound_detection: { enabled, level } });
      setFeedback({ kind: "ok", text: enabled ? `Sounds from ${name} at level ${level} or louder become events.` : `Sound detection is off for ${name}.` });
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
      refresh();
    }
  };
  const setSound = async (name: string, on: boolean) => {
    setFeedback(undefined);
    setBusy(`audio:${name}`);
    try {
      await request(`/api/aerie/cameras/${encodeURIComponent(name)}`, "PUT", { audio: on });
      clearAudioCache();
      setFeedback({ kind: "ok", text: on ? `Sound is on for ${name}. It is recorded with the video.` : `Sound is off for ${name}.` });
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(undefined);
      refresh();
    }
  };

  return (
    <>
      {error && <Alert type="warning" showIcon title="The last refresh failed" description={error} style={{ marginBottom: 16 }} />}
      <FeedbackAlert feedback={feedback} />

      <Card
        className="settings-section-card"
        title="Cameras"
        extra={<Tag>{cameras.length}</Tag>}
      >
        <SectionHint>
          Rename a camera or add one with its stream URL. Renaming starts a new name for future recordings; earlier
          recordings stay under the old name.
        </SectionHint>
        {cameras.length === 0 ? (
          <Typography.Text type="secondary" style={{ display: "block", marginTop: 10 }}>
            No cameras in the pool yet.
          </Typography.Text>
        ) : (
          <div className="discovery-list" style={{ marginTop: 10 }}>
            {cameras.map((name) => (
              <div className="discovery-row" key={name}>
                {editing?.old === name ? (
                  <>
                    <div className="discovery-main">
                      <Input
                        aria-label={`New name for ${name}`}
                        value={editing.value}
                        onChange={(e) => setEditing({ old: name, value: e.target.value })}
                        onPressEnter={() => void saveRename()}
                      />
                    </div>
                    <div className="camera-rename-actions">
                      <Button type="primary" loading={busy === `rename:${name}`} disabled={!!busy} onClick={() => void saveRename()}>
                        Save
                      </Button>
                      <Button disabled={busy === `rename:${name}`} onClick={() => setEditing(undefined)}>
                        Cancel
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="discovery-main">
                      <span className="discovery-name">{name}</span>
                    </div>
                    <OnvifTag camera={name} />
                    {sources.has(name) && <Tag>{sourceNames[sources.get(name)!]}</Tag>}
                    {audio.has(name) && (
                      <span className="camera-sound">
                        Sound
                        <Switch
                          size="small"
                          aria-label={`Sound for ${name}`}
                          checked={audio.get(name)}
                          loading={busy === `audio:${name}`}
                          disabled={!!busy}
                          onChange={(on) => void setSound(name, on)}
                        />
                      </span>
                    )}
                    {declared.has(name) && (
                      <span className="camera-sound">
                        Sound events
                        <Switch
                          size="small"
                          aria-label={`Sound detection for ${name}`}
                          checked={!!declared.get(name)!.sound_detection}
                          loading={busy === `detect:${name}`}
                          disabled={!!busy}
                          onChange={(on) => void setSoundDetection(name, on, declared.get(name)!.sound_trigger ?? 60)}
                        />
                        {declared.get(name)!.sound_detection && (
                          <>
                            <Slider
                              className="camera-sound-level"
                              ariaLabelForHandle={`Trigger level for ${name}`}
                              min={1}
                              max={100}
                              key={declared.get(name)!.sound_trigger}
                              defaultValue={declared.get(name)!.sound_trigger ?? 60}
                              disabled={!!busy}
                              tooltip={{ formatter: (v) => `Trigger at ${v} of 100` }}
                              onChangeComplete={(v) => void setSoundDetection(name, true, v)}
                            />
                            <span className="camera-sound-now">
                              {declared.get(name)!.sound_level === undefined ? "Listening…" : `Now ${declared.get(name)!.sound_level}`}
                              {` · triggers at ${declared.get(name)!.sound_trigger}`}
                            </span>
                          </>
                        )}
                      </span>
                    )}
                    {sources.get(name) === "manual" && (
                      <Button
                        danger
                        loading={busy === `remove:${name}`}
                        disabled={!!busy}
                        onClick={() => void run({ action: "remove", camera: name }, `remove:${name}`, "Removed.")}
                      >
                        Remove
                      </Button>
                    )}
                    <Button
                      icon={<EditOutlined />}
                      disabled={!!busy}
                      onClick={() => setEditing({ old: name, value: name })}
                    >
                      Rename
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="settings-section-card" title="Add camera manually">
        <SectionHint>Use the camera's RTSP or stream URL. Choose an existing camera to copy its recording and detection settings.</SectionHint>
        <div className="camera-add-form">
          <div className="camera-field">
            <label htmlFor="camera-add-name">Camera name</label>
            <Input
              id="camera-add-name"
              placeholder="front_door"
              value={newName}
              disabled={!!busy}
              onChange={(e) => setNewName(e.target.value)}
              onPressEnter={() => void addManual()}
            />
          </div>
          <div className="camera-field">
            <label htmlFor="camera-add-url">Camera URL</label>
            <Input
              id="camera-add-url"
              placeholder="rtsp://user:password@192.168.1.20/stream1"
              value={newUrl}
              disabled={!!busy}
              onChange={(e) => setNewUrl(e.target.value)}
              onPressEnter={() => void addManual()}
            />
          </div>
          <div className="camera-field">
            <label htmlFor="camera-add-like">Copy settings from</label>
            <Select
              id="camera-add-like"
              allowClear
              placeholder="Default settings"
              value={newLike}
              disabled={!!busy}
              onChange={(v) => setNewLike(v)}
              options={cameras.map((name) => ({ value: name, label: name }))}
            />
          </div>
        </div>
        <div className="camera-add-actions">
          <Button
            type="primary"
            icon={<PlusOutlined />}
            loading={busy === "manual-add"}
            disabled={!!busy}
            onClick={() => void addManual()}
          >
            Add camera
          </Button>
        </div>
      </Card>

      <Card className="settings-section-card" title="Find cameras">
        <div className="setting-row">
          <div className="setting-copy">
            <div className="setting-title">
              <label htmlFor="discovery-auto" className="setting-label">
                Add new cameras automatically
              </label>
            </div>
            <span className="setting-help">Searches your network for cameras like the ones you have, every few minutes, and records them.</span>
          </div>
          <div className="setting-control">
            <Switch
              id="discovery-auto"
              aria-label="Add new cameras automatically"
              checked={data.auto}
              loading={busy === "auto"}
              disabled={busy === "auto"}
              onChange={(on) => void run({ action: "auto", on }, "auto", "Saved.")}
            />
          </div>
        </div>

        <div className="scan-state" role="status" aria-live="polite">
          {data.scanning && <SyncOutlined spin />}
          <span>{scanText}</span>
        </div>

        <div className="settings-actions">
          <Button
            type="primary"
            icon={<SearchOutlined />}
            loading={scanning}
            disabled={data.scanning || busy === "scan"}
            onClick={() => void run({ action: "scan" }, "scan", "Search started.")}
          >
            Search now
          </Button>
        </div>
      </Card>

      {data.found.length > 0 && (
        <Card
          className="settings-section-card"
          title="Found, not added"
          extra={<Tag color="blue">{data.found.length}</Tag>}
        >
          <div className="discovery-list">
            {data.found.map((f) => (
              <div className="discovery-row" key={f.address}>
                <div className="discovery-main">
                  <span className="discovery-name">{f.address}</span>
                  <span className={"discovery-meta" + (f.problem ? " problem" : "")}>
                    {f.problem ? capitalize(f.problem) : `Looks like ${f.like}`}
                  </span>
                </div>
                {!f.problem && (
                  <Button
                    icon={<PlusOutlined />}
                    loading={busy === `add:${f.address}`}
                    disabled={!!busy}
                    onClick={() => void run({ action: "add", camera: f.address }, `add:${f.address}`, "Added.")}
                  >
                    Add
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {data.added.length > 0 && (
        <Card className="settings-section-card" title="Added by searching" extra={<Tag>{data.added.length}</Tag>}>
          <SectionHint>Removing one keeps its recordings, and it is not added again.</SectionHint>
          <div className="discovery-list" style={{ marginTop: 10 }}>
            {data.added.map((c) => (
              <div className="discovery-row" key={c.name}>
                <div className="discovery-main">
                  <span className="discovery-name">{c.name}</span>
                  <span className="discovery-meta">
                    {c.address} · set up like {c.like}
                  </span>
                </div>
                <Button
                  danger
                  loading={busy === `remove:${c.name}`}
                  disabled={!!busy}
                  onClick={() => void run({ action: "remove", camera: c.name }, `remove:${c.name}`, "Removed.")}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {data.found.length === 0 && data.added.length === 0 && (
        <Typography.Text type="secondary" style={{ display: "block", padding: "0 2px" }}>
          No cameras are waiting to be added yet.
        </Typography.Text>
      )}
    </>
  );
}

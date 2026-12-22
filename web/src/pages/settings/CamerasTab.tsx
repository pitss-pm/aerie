// Cameras tab: automatic discovery, manual search, and the cameras found but
// not yet added or added by a search.

import { useState } from "react";
import { Alert, Button, Card, Input, Skeleton, Switch, Tag, Typography } from "antd";
import { PlusOutlined, SearchOutlined, SyncOutlined } from "@ant-design/icons";
import { request } from "./api";
import { capitalize } from "./format";
import { useDiscovery } from "./useDiscovery";
import { FeedbackAlert, SectionHint } from "./ui";
import type { Feedback } from "./types";

const sourceNames = { yaml: "Configuration file", discovered: "Found by searching", manual: "Added by hand" };

export default function CamerasTab({ active }: { active: boolean }) {
  const { data, error, loading, refresh } = useDiscovery(active);
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<string>();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");

  // run posts one action and tells whether it was accepted.
  const run = async (body: Record<string, unknown>, key: string, success?: string) => {
    setFeedback(undefined);
    setBusy(key);
    try {
      await request("/api/aerie/discovery", "POST", body);
      if (success) setFeedback({ kind: "ok", text: success });
      return true;
    } catch (e) {
      setFeedback({ kind: "error", text: (e as Error).message });
      return false;
    } finally {
      setBusy(undefined);
      refresh();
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

  return (
    <>
      {error && <Alert type="warning" showIcon title="The last refresh failed" description={error} style={{ marginBottom: 16 }} />}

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

        <FeedbackAlert feedback={feedback} />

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

      {data.cameras && (
        <Card className="settings-section-card" title="Your cameras" extra={<Tag>{data.cameras.length}</Tag>}>
          <SectionHint>Cameras from the configuration file are changed there.</SectionHint>
          <div className="discovery-list" style={{ marginTop: 10 }}>
            {data.cameras.map((c) => (
              <div className="discovery-row" key={c.name}>
                <div className="discovery-main">
                  <span className="discovery-name">{c.name}</span>
                  <span className="discovery-meta">{c.address}</span>
                </div>
                <Tag>{sourceNames[c.source]}</Tag>
                {c.source === "manual" && (
                  <Button
                    danger
                    loading={busy === `remove:${c.name}`}
                    disabled={!!busy}
                    onClick={() => void run({ action: "remove", camera: c.name }, `remove:${c.name}`, "Removed.")}
                  >
                    Remove
                  </Button>
                )}
              </div>
            ))}
          </div>
          <form
            className="settings-actions"
            onSubmit={(e) => {
              e.preventDefault();
              void run({ action: "create", camera: name, url }, "create", "Added.").then((ok) => {
                if (!ok) return;
                setName("");
                setUrl("");
              });
            }}
          >
            <Input aria-label="Camera name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input.Password aria-label="Camera address" placeholder="rtsp://…" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button htmlType="submit" icon={<PlusOutlined />} loading={busy === "create"} disabled={!!busy || !name || !url}>
              Add camera
            </Button>
          </form>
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

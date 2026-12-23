// Backup card: save the configuration (the camera database, the settings file
// and the retention/storage settings) to the storage backend as a zip, list
// what has been saved, and restore or delete a backup. Also a button to write
// the current configuration back to the YAML file the node was started from.

import { useEffect, useState } from "react";
import { Button, Card, List, Popconfirm, Space, Typography } from "antd";
import { ApiError, request } from "./api";
import { GB, MB, dayLabel } from "./format";
import { FeedbackAlert } from "./ui";
import type { Feedback } from "./types";

export type BackupRecord = {
  id: string;
  created: string;
  app: string;
  size: number;
  contents: string[];
};

// A backup can be small (just the database), so show KB and B too, unlike the
// recording-sized figures elsewhere.
const backupSize = (b: number) =>
  b >= GB ? (b / GB).toFixed(1) + " GB" : b >= MB ? (b / MB).toFixed(1) + " MB" : b >= 1024 ? Math.round(b / 1024) + " KB" : b + " B";

const friendly: Record<string, string> = {
  "aerie.db": "cameras & keys",
  "settings.yaml": "settings",
  "retention.json": "retention & storage",
};

export default function BackupCard() {
  const [backups, setBackups] = useState<BackupRecord[]>();
  const [loadError, setLoadError] = useState<string>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<string>(); // id of the row acting, or "new"/"yaml"

  const load = async () => {
    try {
      const data = await request<{ backups: BackupRecord[] }>("/api/aerie/backups");
      setBackups(data.backups);
      setLoadError(undefined);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : "Could not load backups");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const run = async (what: string, fn: () => Promise<Feedback>) => {
    setBusy(what);
    setFeedback(undefined);
    try {
      setFeedback(await fn());
    } catch (e) {
      setFeedback({ kind: "error", text: e instanceof ApiError ? e.message : "Something went wrong" });
    } finally {
      setBusy(undefined);
      await load();
    }
  };

  const backup = () =>
    run("new", async () => {
      await request("/api/aerie/backups", "POST");
      return { kind: "ok", text: "A new backup was saved to storage." };
    });

  const restore = (id: string) =>
    run(id, async () => {
      await request(`/api/aerie/backups/${encodeURIComponent(id)}/restore`, "POST");
      return {
        kind: "warning",
        text: "The backup was restored. Restart Aerie for the restored cameras to take effect.",
      };
    });

  const remove = (id: string) =>
    run(id, async () => {
      await request(`/api/aerie/backups/${encodeURIComponent(id)}`, "DELETE");
      return { kind: "ok", text: "The backup was deleted." };
    });

  const updateYAML = () =>
    run("yaml", async () => {
      const r = await request<{ path: string }>("/api/aerie/config/yaml", "POST");
      return { kind: "ok", text: `The configuration was written to ${r.path}. It takes effect at the next restart.` };
    });

  return (
    <Card className="settings-section-card" title="Backup and restore">
      <Typography.Paragraph type="secondary">
        A backup holds this node's camera database (cameras and their device keys), the settings file and the
        retention and storage settings, zipped and stored next to the recordings on the storage backend. Restoring
        replaces the current configuration; it takes effect when Aerie next restarts.
      </Typography.Paragraph>

      <Space wrap style={{ marginBottom: 16 }}>
        <Button type="primary" loading={busy === "new"} disabled={!!busy} onClick={() => void backup()}>
          Back up now
        </Button>
        <Button loading={busy === "yaml"} disabled={!!busy} onClick={() => void updateYAML()}>
          Update the YAML config file
        </Button>
      </Space>

      <FeedbackAlert feedback={feedback} />

      {loadError ? (
        <Typography.Paragraph type="danger">{loadError}</Typography.Paragraph>
      ) : (
        <List
          size="small"
          loading={backups === undefined}
          locale={{ emptyText: "No backups yet." }}
          dataSource={backups ?? []}
          rowKey="id"
          renderItem={(b) => (
            <List.Item
              actions={[
                <Popconfirm
                  key="restore"
                  title="Restore this backup?"
                  description="This replaces the current configuration. Aerie must restart to apply it."
                  okText="Restore"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void restore(b.id)}
                >
                  <Button size="small" danger loading={busy === b.id} disabled={!!busy}>
                    Restore
                  </Button>
                </Popconfirm>,
                <Popconfirm
                  key="delete"
                  title="Delete this backup?"
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void remove(b.id)}
                >
                  <Button size="small" type="text" disabled={!!busy}>
                    Delete
                  </Button>
                </Popconfirm>,
              ]}
            >
              <List.Item.Meta
                title={dayLabel(b.created)}
                description={
                  <Typography.Text type="secondary">
                    {backupSize(b.size)} · {b.contents.map((c) => friendly[c] ?? c).join(", ")}
                  </Typography.Text>
                }
              />
            </List.Item>
          )}
        />
      )}
    </Card>
  );
}

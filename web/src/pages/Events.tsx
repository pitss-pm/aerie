import { useCallback, useState } from "react";
import { Alert, Button, Image, Modal, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { api } from "../api";
import type { Event } from "../types";
import { clock } from "../lib/format";
import { usePolling } from "../hooks/usePolling";

export default function Events() {
  const [shown, setShown] = useState<Event | null>(null);
  const [actionError, setActionError] = useState<string>();
  const load = useCallback(() => api<Event[]>("/api/events?limit=100"), []);
  const { data, error, loading, reload } = usePolling(load);

  const remove = async (e: Event) => {
    if (!confirm("Delete this event? The recordings stay.")) return;
    try {
      await api(`/api/events/${e.id}`, { method: "DELETE" });
      reload();
    } catch (x) {
      setActionError((x as Error).message);
    }
  };

  const columns: ColumnsType<Event> = [
    { title: "Time", dataIndex: "start_time", render: (t: number) => clock(t), sorter: (a, b) => a.start_time - b.start_time, defaultSortOrder: "descend" },
    {
      title: "Picture",
      dataIndex: "id",
      render: (_: string, e) => (
        <Image src={`/api/events/${e.id}/thumbnail.jpg`} width={96} height={54} style={{ objectFit: "cover", borderRadius: 6 }} preview={false} onClick={() => setShown(e)} />
      ),
    },
    { title: "Camera", dataIndex: "camera" },
    { title: "Label", dataIndex: "label", render: (l: string) => <Tag>{l}</Tag> },
    { title: "Score", dataIndex: "top_score", render: (s: number) => Math.round(s * 100) + "%" },
    { title: "State", dataIndex: "end_time", render: (t: number | null) => (t ? "ended" : <Tag color="green">going</Tag>) },
    {
      title: "",
      key: "actions",
      render: (_: unknown, e: Event) => (
        <Space>
          <Button size="small" onClick={() => setShown(e)}>View</Button>
          <Button size="small" danger onClick={() => remove(e)}>Delete</Button>
        </Space>
      ),
    },
  ];

  return (
    <>
      {(error || actionError) && (
        <Alert type="error" showIcon closable message={error || actionError} onClose={() => setActionError(undefined)} style={{ marginBottom: 16 }} />
      )}
      <Table rowKey="id" loading={loading} columns={columns} dataSource={data ?? []} pagination={{ pageSize: 20 }} />
      <Modal
        open={!!shown}
        title={shown && `${shown.camera} · ${shown.label} · ${clock(shown.start_time)}`}
        footer={null}
        width={860}
        onCancel={() => setShown(null)}
      >
        {shown && (
          <video key={shown.id} src={`/api/events/${shown.id}/clip.mp4`} controls autoPlay muted playsInline style={{ width: "100%", background: "#000", borderRadius: 8 }} />
        )}
      </Modal>
    </>
  );
}

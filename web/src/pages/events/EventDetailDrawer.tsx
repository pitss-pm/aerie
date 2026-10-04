// The event detail drawer: snapshot, seekable clip, every field of the event,
// download links, copy link, open in Playback, previous/next navigation and
// delete with a styled confirmation.

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Image,
  message,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  DeleteOutlined,
  DownloadOutlined,
  LeftOutlined,
  LinkOutlined,
  PlayCircleOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { dateTimeOf, durationOf, lasted, percent, playbackLink, type UiConfig } from "./format";
import type { EventRow } from "./useEvents";
import { useMediaQuery } from "./useMediaQuery";
import EventClipPlayer from "./EventClipPlayer";
import ConfirmDeleteButton from "./ConfirmDelete";

// EventSnapshot is the big picture of the event, with a placeholder when the
// node kept none or it fails to load.
function EventSnapshot({ event }: { event: EventRow }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  if (!event.has_snapshot || failed) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No snapshot was kept for this event." />;
  }
  return (
    <Image
      src={`/api/events/${encodeURIComponent(event.id)}/snapshot.jpg`}
      alt={`Snapshot of ${event.label} on ${event.camera}`}
      onError={() => setFailed(true)}
      styles={{ root: { width: "100%" } }}
      style={{
        width: "100%",
        maxHeight: 300,
        objectFit: "contain",
        borderRadius: token.borderRadiusLG,
        background: token.colorFillQuaternary,
      }}
    />
  );
}

function ZoneTags({ zones }: { zones: string[] }) {
  if (zones.length === 0) return <Typography.Text type="secondary">None</Typography.Text>;
  return (
    <Space size={4} wrap>
      {zones.map((z) => (
        <Tag key={z} style={{ marginInlineEnd: 0 }}>
          {z}
        </Tag>
      ))}
    </Space>
  );
}

async function copyText(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  let ok = false;
  try {
    ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } finally {
    el.remove();
  }
  if (!ok) throw new Error("copy is not available");
}

export default function EventDetailDrawer({
  open,
  event,
  loading,
  error,
  position,
  hasPrev,
  hasNext,
  ui = {},
  configLoading = false,
  onPendingPlayback,
  onPrev,
  onNext,
  onClose,
  onDelete,
  deleting,
  actionError,
  onClearActionError,
}: {
  open: boolean;
  event?: EventRow;
  loading?: boolean;
  error?: string;
  position?: { index: number; total: number };
  hasPrev: boolean;
  hasNext: boolean;
  ui?: UiConfig;
  configLoading?: boolean;
  onPendingPlayback?: () => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onDelete: (e: EventRow) => Promise<void>;
  deleting: boolean;
  actionError?: string;
  onClearActionError: () => void;
}) {
  const narrow = useMediaQuery("(max-width: 767px)");

  // Left and right arrows step through the list while the drawer is open,
  // unless the user is typing or working the video controls.
  useEffect(() => {
    if (!open || !event) return;
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "VIDEO"].includes(t.tagName))) return;
      if (ev.key === "ArrowLeft" && hasPrev) {
        ev.preventDefault();
        onPrev();
      } else if (ev.key === "ArrowRight" && hasNext) {
        ev.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, event, hasPrev, hasNext, onPrev, onNext]);

  const base = event ? `/api/events/${encodeURIComponent(event.id)}` : "";
  const title = event ? (
    <Space wrap size={4}>
      <span>{event.camera}</span>
      <Tag style={{ marginInlineEnd: 0 }}>{event.label}</Tag>
      {event.sub_label && (
        <Tag color="blue" style={{ marginInlineEnd: 0 }}>
          {event.sub_label}
        </Tag>
      )}
      {event.stationary && (
        <Tag color="gold" style={{ marginInlineEnd: 0 }}>
          stationary
        </Tag>
      )}
      {event.end_time ? <Tag style={{ marginInlineEnd: 0 }}>Ended</Tag> : <Tag color="green" style={{ marginInlineEnd: 0 }}>Ongoing</Tag>}
    </Space>
  ) : (
    "Event"
  );

  const extra =
    event && position ? (
      <Space size={4}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {position.index + 1} / {position.total}
        </Typography.Text>
        <Tooltip title="Previous event">
          <Button size="small" icon={<LeftOutlined />} aria-label="Previous event" disabled={!hasPrev} onClick={onPrev} />
        </Tooltip>
        <Tooltip title="Next event">
          <Button size="small" icon={<RightOutlined />} aria-label="Next event" disabled={!hasNext} onClick={onNext} />
        </Tooltip>
      </Space>
    ) : undefined;

  const duration = event ? durationOf(event) : undefined;

  const copyLink = async () => {
    try {
      await copyText(window.location.href);
      message.success("Link copied");
    } catch {
      message.error("The link could not be copied");
    }
  };

  const footer = event ? (
    <Flex justify="space-between" align="center" wrap gap={8}>
      <Space wrap size={8}>
        {event.has_snapshot && (
          <Button icon={<DownloadOutlined />} href={`${base}/snapshot.jpg`} download={`event-${event.id}-snapshot.jpg`}>
            Download snapshot
          </Button>
        )}
        {event.has_clip && (
          <Button icon={<DownloadOutlined />} href={`${base}/clip.mp4`} download={`event-${event.id}-clip.mp4`}>
            Download clip
          </Button>
        )}
        <Button icon={<LinkOutlined />} onClick={copyLink}>
          Copy link
        </Button>
        <Button
          icon={<PlayCircleOutlined />}
          href={playbackLink(event, ui)}
          onClick={(e) => {
            // Wait for /api/config so the day and at= use the configured zone.
            if (configLoading) {
              e.preventDefault();
              onPendingPlayback?.();
            }
          }}
        >
          Open in Playback
        </Button>
      </Space>
      <Space wrap size={8}>
        <Button onClick={onClose}>Close</Button>
        <ConfirmDeleteButton
          icon={<DeleteOutlined />}
          loading={deleting}
          onConfirm={() => onDelete(event)}
        >
          Delete event
        </ConfirmDeleteButton>
      </Space>
    </Flex>
  ) : undefined;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size={narrow ? "100%" : 720}
      title={title}
      extra={extra}
      footer={footer}
      styles={{ body: { paddingTop: 12 } }}
    >
      {loading && <Skeleton active paragraph={{ rows: 7 }} />}

      {!loading && error && !event && (
        <Alert
          type="error"
          showIcon
          title="The event cannot be read"
          description={
            <Flex vertical gap={8} align="flex-start" style={{ minWidth: 0 }}>
              <span>{error}</span>
              <Button size="small" onClick={onClose}>
                Close
              </Button>
            </Flex>
          }
        />
      )}

      {event && (
        <Flex vertical gap={16}>
          {actionError && (
            <Alert
              type="error"
              showIcon
              title="The event could not be deleted"
              description={actionError}
              closable
              onClose={onClearActionError}
            />
          )}

          <section aria-label="Snapshot">
            <EventSnapshot key={event.id} event={event} />
          </section>

          <section aria-label="Clip">
            {event.has_clip ? (
              <EventClipPlayer key={event.id} event={event} />
            ) : (
              <Alert type="info" showIcon title="No clip was kept for this event." />
            )}
          </section>

          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              { key: "camera", label: "Camera", children: event.camera },
              {
                key: "label",
                label: "Label",
                children: (
                  <Space size={4} wrap>
                    <Tag style={{ marginInlineEnd: 0 }}>{event.label}</Tag>
                    {event.sub_label && (
                      <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                        {event.sub_label}
                      </Tag>
                    )}
                  </Space>
                ),
              },
              {
                key: "sub_label",
                label: "Sub-label",
                children: event.sub_label ?? <Typography.Text type="secondary">None</Typography.Text>,
              },
              {
                key: "state",
                label: "State",
                children: event.end_time ? "Ended" : "Ongoing",
              },
              { key: "started", label: "Started", children: dateTimeOf(event.start_time, ui) },
              {
                key: "ended",
                label: "Ended",
                children: event.end_time ? dateTimeOf(event.end_time, ui) : <Typography.Text type="secondary">Not yet</Typography.Text>,
              },
              {
                key: "duration",
                label: "Duration",
                children: duration !== undefined ? lasted(duration) : <Typography.Text type="secondary">Still going</Typography.Text>,
              },
              { key: "top_score", label: "Top score", children: percent(event.top_score) },
              { key: "score", label: "Score", children: percent(event.score) },
              {
                key: "movement",
                label: "Movement",
                children: event.stationary ? <Tag color="gold">Stationary</Tag> : "Moving",
              },
              {
                key: "entered_zones",
                label: "Zones entered",
                children: <ZoneTags zones={event.entered_zones ?? []} />,
              },
              {
                key: "zones",
                label: "Zones now",
                children: <ZoneTags zones={event.zones ?? []} />,
              },
              {
                key: "box",
                label: "Box",
                children: event.box?.length === 4 ? (
                  <Space size={6} wrap>
                    <Typography.Text code>{event.box.join(", ")}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {Math.max(0, event.box[2] - event.box[0])} × {Math.max(0, event.box[3] - event.box[1])} px
                    </Typography.Text>
                  </Space>
                ) : (
                  <Typography.Text type="secondary">None</Typography.Text>
                ),
              },
              {
                key: "clip",
                label: "Clip",
                children: event.has_clip ? <Tag color="success">kept</Tag> : <Tag>none</Tag>,
              },
              {
                key: "snapshot",
                label: "Snapshot",
                children: event.has_snapshot ? <Tag color="success">kept</Tag> : <Tag>none</Tag>,
              },
              {
                key: "id",
                label: "Event ID",
                children: (
                  <Typography.Text code copyable>
                    {event.id}
                  </Typography.Text>
                ),
              },
            ]}
          />
        </Flex>
      )}
    </Drawer>
  );
}

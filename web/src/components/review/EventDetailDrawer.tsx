// EventDetailDrawer shows one event: its snapshot, clip, metadata, download
// links, previous/next navigation and delete confirmation, with clear failure
// states when a picture or clip is missing or cannot be loaded.

import { useState } from "react";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Grid,
  Image,
  Popconfirm,
  Row,
  Space,
  Tag,
  Typography,
  theme,
} from "antd";
import { DeleteOutlined, DownloadOutlined, LeftOutlined, RightOutlined } from "@ant-design/icons";
import type { Event } from "../../types";
import { clock } from "../../lib/format";
import { formatDuration, percent } from "../../lib/review";

type Props = {
  event?: Event;
  prev?: Event;
  next?: Event;
  position?: { index: number; total: number };
  onClose: () => void;
  onNavigate: (event: Event) => void;
  onDelete: () => void | Promise<void>;
  deleting?: boolean;
  error?: string;
  onDismissError?: () => void;
};

function DownloadAction({ href, filename, label, icon }: { href?: string; filename?: string; label: string; icon: ReactNode }) {
  if (!href) {
    return (
      <Button icon={icon} disabled aria-label={label}>
        {label}
      </Button>
    );
  }
  return (
    <a href={href} download={filename} aria-label={label} style={{ textDecoration: "none", display: "inline-flex" }}>
      <Button icon={icon} tabIndex={-1}>
        {label}
      </Button>
    </a>
  );
}

const MEDIA_HEIGHT = 190;

// Snapshot is the picture of an event in the drawer.
function Snapshot({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  if (!event.has_snapshot || failed) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No snapshot was kept for this event." />;
  }
  return (
    <Image
      src={`/api/events/${event.id}/snapshot.jpg`}
      alt={`Snapshot of ${event.label} on ${event.camera}`}
      onError={() => setFailed(true)}
      style={{ width: "100%", height: MEDIA_HEIGHT, objectFit: "contain", borderRadius: token.borderRadiusLG }}
    />
  );
}

// Clip plays the event's recording and offers a retry when it cannot load.
function Clip({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (!event.has_clip) {
    return <Alert type="info" showIcon title="No clip was kept for this event." />;
  }
  return (
    <>
      {failed && (
        <Alert
          type="error"
          showIcon
          title="The clip cannot be played"
          description="The clip could not be loaded. Try again, or download it below."
          action={
            <Button
              size="small"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          }
          style={{ marginBottom: 8 }}
        />
      )}
      <video
        key={`${event.id}-${attempt}`}
        controls
        playsInline
        preload="metadata"
        aria-label={`Clip of ${event.label} on ${event.camera}`}
        src={`/api/events/${event.id}/clip.mp4`}
        poster={event.has_snapshot ? `/api/events/${event.id}/snapshot.jpg` : undefined}
        onError={() => setFailed(true)}
        style={{
          width: "100%",
          height: MEDIA_HEIGHT,
          objectFit: "contain",
          background: "#000",
          borderRadius: token.borderRadiusLG,
          display: failed ? "none" : "block",
        }}
      />
    </>
  );
}

export default function EventDetailDrawer({
  event,
  prev,
  next,
  position,
  onClose,
  onNavigate,
  onDelete,
  deleting,
  error,
  onDismissError,
}: Props) {
  const screens = Grid.useBreakpoint();
  const otherZones = event ? event.zones.filter((z) => !event.entered_zones.includes(z)) : [];

  const items: { key: string; label: string; children: ReactNode }[] = event
    ? [
        {
          key: "time",
          label: "Time",
          children: clock(event.start_time) + (event.end_time ? " – " + clock(event.end_time) : " – ongoing"),
        },
        {
          key: "duration",
          label: "Duration",
          children: event.end_time ? formatDuration(event.end_time - event.start_time) : "Still going",
        },
        { key: "camera", label: "Camera", children: event.camera },
        { key: "label", label: "Label", children: event.sub_label ? `${event.label} · ${event.sub_label}` : event.label },
        { key: "score", label: "Score", children: `${percent(event.score)} now, ${percent(event.top_score)} at most` },
        { key: "state", label: "Movement", children: event.stationary ? "Stationary" : "Moving" },
        {
          key: "status",
          label: "Status",
          children: event.end_time ? (
            <Tag style={{ marginInlineEnd: 0 }}>Ended</Tag>
          ) : (
            <Tag color="green" style={{ marginInlineEnd: 0 }}>
              Ongoing
            </Tag>
          ),
        },
        {
          key: "zones",
          label: "Zones entered",
          children: event.entered_zones.length ? (
            event.entered_zones.map((z) => <Tag key={z}>{z}</Tag>)
          ) : (
            <Typography.Text type="secondary">None</Typography.Text>
          ),
        },
        ...(otherZones.length > 0
          ? [{ key: "other-zones", label: "Other zones", children: otherZones.map((z) => <Tag key={z}>{z}</Tag>) }]
          : []),
      ]
    : [];

  return (
    <Drawer
      open={!!event}
      size={screens.md ? 720 : "100%"}
      onClose={onClose}
      title={
        event && (
          <Space wrap size={4}>
            <span>{event.camera}</span>
            <Tag style={{ marginInlineEnd: 0 }}>{event.sub_label ? `${event.label} · ${event.sub_label}` : event.label}</Tag>
            {event.stationary && (
              <Tag color="gold" style={{ marginInlineEnd: 0 }}>
                stationary
              </Tag>
            )}
            {event.end_time ? (
              <Tag style={{ marginInlineEnd: 0 }}>Ended</Tag>
            ) : (
              <Tag color="green" style={{ marginInlineEnd: 0 }}>
                Ongoing
              </Tag>
            )}
          </Space>
        )
      }
      extra={
        event && (
          <Space size={4}>
            <Button
              size="small"
              icon={<LeftOutlined />}
              aria-label="Previous event"
              disabled={!prev}
              onClick={() => prev && onNavigate(prev)}
            />
            {position && (
              <Typography.Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                {position.index} of {position.total}
              </Typography.Text>
            )}
            <Button
              size="small"
              icon={<RightOutlined />}
              aria-label="Next event"
              disabled={!next}
              onClick={() => next && onNavigate(next)}
            />
          </Space>
        )
      }
    >
      {event && (
        <Flex vertical gap={16}>
          {error && (
            <Alert
              type="error"
              showIcon
              title="The event could not be deleted"
              description={error}
              closable
              onClose={onDismissError}
            />
          )}
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Space size={8} wrap>
              <DownloadAction
                href={event.has_snapshot ? `/api/events/${event.id}/snapshot.jpg` : undefined}
                filename={`${event.camera}-${event.id}-snapshot.jpg`}
                label="Download snapshot"
                icon={<DownloadOutlined />}
              />
              <DownloadAction
                href={event.has_clip ? `/api/events/${event.id}/clip.mp4` : undefined}
                filename={`${event.camera}-${event.id}-clip.mp4`}
                label="Download clip"
                icon={<DownloadOutlined />}
              />
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {event.id}
            </Typography.Text>
          </Flex>
          <Row gutter={[12, 12]}>
            <Col xs={24} sm={12}>
              <Snapshot key={`snapshot-${event.id}`} event={event} />
            </Col>
            <Col xs={24} sm={12}>
              <Clip key={`clip-${event.id}`} event={event} />
            </Col>
          </Row>
          <Descriptions size="small" column={1} bordered items={items} />
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Deleting removes the event; its recordings stay.
            </Typography.Text>
            <Popconfirm
              title="Delete this event?"
              description="Its recordings stay."
              okText="Delete"
              okButtonProps={{ danger: true }}
              onConfirm={() => {
                void onDelete();
              }}
            >
              <Button danger icon={<DeleteOutlined />} loading={deleting} aria-label="Delete event">
                Delete event
              </Button>
            </Popconfirm>
          </Flex>
        </Flex>
      )}
    </Drawer>
  );
}

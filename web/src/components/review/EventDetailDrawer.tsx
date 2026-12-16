// EventDetailDrawer shows one event: its snapshot, clip, metadata, download
// links, open-in-playback and copy-link actions, previous/next navigation and
// delete confirmation, with clear loading, failure and missing-picture states.
// The clip is always offered and probed by the video element itself, because
// the node serves clips even when the event's has_clip flag is false.

import { useEffect, useState } from "react";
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
  Skeleton,
  Space,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  LeftOutlined,
  PlayCircleOutlined,
  RightOutlined,
} from "@ant-design/icons";
import type { Event } from "../../types";
import { formatDuration, formatTimestamp, percent } from "../../lib/review";
import type { TimeConfig } from "../../lib/review";

type Props = {
  open: boolean;
  event?: Event;
  loading?: boolean;
  loadError?: string;
  onRetry?: () => void;
  prev?: Event;
  next?: Event;
  position?: { index: number; total: number };
  onClose: () => void;
  onAfterClose?: () => void;
  onNavigate: (event: Event) => void;
  onDelete: () => void | Promise<void>;
  deleting?: boolean;
  actionError?: string;
  onDismissError?: () => void;
  timeConfig: TimeConfig;
  shareUrl: string;
  playbackUrl?: string;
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
      src={`/api/events/${encodeURIComponent(event.id)}/snapshot.jpg`}
      alt={`Snapshot of ${event.label} on ${event.camera}`}
      onError={() => setFailed(true)}
      style={{ width: "100%", height: MEDIA_HEIGHT, objectFit: "contain", borderRadius: token.borderRadiusLG }}
    />
  );
}

// Clip plays the event's recording and offers a retry when it cannot load.
// It never trusts has_clip: the video element probes the clip endpoint and an
// error (404/501) shows the honest unavailable state.
function Clip({ event }: { event: Event }) {
  const { token } = theme.useToken();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
        src={`/api/events/${encodeURIComponent(event.id)}/clip.mp4`}
        poster={event.has_snapshot ? `/api/events/${encodeURIComponent(event.id)}/snapshot.jpg` : undefined}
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

// CopyLinkButton copies the deep link to this event and reports success or
// failure next to the button instead of pretending it worked.
function CopyLinkButton({ url }: { url: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  useEffect(() => {
    setStatus("idle");
  }, [url]);

  const fallbackCopy = (): boolean => {
    try {
      const area = document.createElement("textarea");
      area.value = url;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = typeof document.execCommand === "function" && document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  };

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus("copied");
        return;
      }
    } catch {
      /* fall through to the fallback copy path */
    }
    setStatus(fallbackCopy() ? "copied" : "error");
  };

  return (
    <>
      <Button icon={<CopyOutlined />} onClick={() => void copy()} aria-label="Copy link">
        Copy link
      </Button>
      {status === "copied" && (
        <Typography.Text type="success" role="status" style={{ fontSize: 12 }}>
          Link copied
        </Typography.Text>
      )}
      {status === "error" && (
        <Typography.Text type="danger" role="status" style={{ fontSize: 12 }}>
          Could not copy the link
        </Typography.Text>
      )}
    </>
  );
}

export default function EventDetailDrawer({
  open,
  event,
  loading,
  loadError,
  onRetry,
  prev,
  next,
  position,
  onClose,
  onAfterClose,
  onNavigate,
  onDelete,
  deleting,
  actionError,
  onDismissError,
  timeConfig,
  shareUrl,
  playbackUrl,
}: Props) {
  const screens = Grid.useBreakpoint();
  const otherZones = event ? event.zones.filter((z) => !event.entered_zones.includes(z)) : [];
  // The delete confirmation belongs to the event it was opened for: once the
  // drawer shows another event, confirmFor no longer matches and the
  // confirmation is closed instead of deleting the newly shown event.
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const confirmOpen = !!event && confirmFor === event.id;

  // Left and right arrows step through the list while the drawer is open,
  // unless the user is typing, working the video controls or confirming a
  // delete (destructive confirmation stays bound to its event).
  useEffect(() => {
    if (!open || !event) return;
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "VIDEO"].includes(t.tagName))) return;
      const popoverOpen =
        confirmOpen || !!document.querySelector(".ant-popconfirm:not(.ant-popover-hidden), .ant-popover:not(.ant-popover-hidden)");
      if (ev.key === "ArrowLeft" && prev) {
        if (popoverOpen) return;
        ev.preventDefault();
        onNavigate(prev);
      } else if (ev.key === "ArrowRight" && next) {
        if (popoverOpen) return;
        ev.preventDefault();
        onNavigate(next);
      } else if (ev.key === "Escape") {
        // An open confirmation popover handles its own Escape first.
        if (popoverOpen) return;
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, event, prev, next, onNavigate, onClose, confirmOpen]);

  const items: { key: string; label: string; children: ReactNode }[] = event
    ? [
        {
          key: "time",
          label: "Time",
          children:
            formatTimestamp(event.start_time, timeConfig) +
            (event.end_time ? " – " + formatTimestamp(event.end_time, timeConfig) : " – ongoing"),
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
      open={open}
      size={screens.md ? 720 : "100%"}
      onClose={onClose}
      afterOpenChange={(visible) => {
        if (!visible) onAfterClose?.();
      }}
      title={
        event ? (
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
        ) : (
          "Event"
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
      {loading && !event && (
        <div role="status" aria-label="Loading event">
          <Skeleton active paragraph={{ rows: 7 }} />
        </div>
      )}
      {!loading && loadError && !event && (
        <Alert
          type="error"
          showIcon
          title="The event cannot be read"
          description={loadError}
          action={
            <Space size={4}>
              {onRetry && (
                <Button size="small" onClick={onRetry}>
                  Try again
                </Button>
              )}
              <Button size="small" aria-label="Close event details" onClick={onClose}>
                Close
              </Button>
            </Space>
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
              onClose={onDismissError}
            />
          )}
          <Flex justify="space-between" align="center" wrap gap={8}>
            <Space size={8} wrap>
              {playbackUrl && (
                <Button href={playbackUrl} icon={<PlayCircleOutlined />} aria-label="Open in playback">
                  Open in playback
                </Button>
              )}
              <CopyLinkButton url={shareUrl} />
              <DownloadAction
                href={event.has_snapshot ? `/api/events/${encodeURIComponent(event.id)}/snapshot.jpg` : undefined}
                filename={`${event.camera}-${event.id}-snapshot.jpg`}
                label="Download snapshot"
                icon={<DownloadOutlined />}
              />
              <DownloadAction
                href={`/api/events/${encodeURIComponent(event.id)}/clip.mp4`}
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
              key={`delete-${event.id}`}
              open={confirmOpen}
              onOpenChange={(next) => setConfirmFor(next ? event.id : null)}
              title="Delete this event?"
              description="Its recordings stay."
              okText="Delete"
              okButtonProps={{ danger: true }}
              onConfirm={() => {
                setConfirmFor(null);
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

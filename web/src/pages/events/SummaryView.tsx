// The label-grouped summary view, like the reference Explore summary: one row
// per label with its event count, thumbnails and a button that opens the list
// filtered to that label.

import type { ReactNode } from "react";
import { Button, Card, Empty, Flex, Skeleton, Space, Tag, Typography, theme } from "antd";
import { RightOutlined } from "@ant-design/icons";
import { timeAgo, type UiConfig } from "./format";
import type { EventFilters } from "./filters";
import type { EventRow } from "./useEvents";
import EventThumbnail from "./EventThumbnail";
import ConfirmDeleteButton from "./ConfirmDelete";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export type LabelGroup = { label: string; events: EventRow[] };

// groupByLabel collects events by label, largest group first then by label.
export function groupByLabel(events: EventRow[]): LabelGroup[] {
  const map = new Map<string, EventRow[]>();
  for (const e of events) {
    const label = e.label || "unknown";
    const list = map.get(label);
    if (list) list.push(e);
    else map.set(label, [e]);
  }
  return [...map.entries()]
    .map(([label, list]) => ({ label, events: list }))
    .sort((a, b) => b.events.length - a.events.length || collator.compare(a.label, b.label));
}

export default function SummaryView({
  events,
  total,
  loading,
  filters,
  deletingId,
  emptyText,
  ui = {},
  onOpen,
  onDelete,
  onFilterLabel,
}: {
  events: EventRow[];
  total: number;
  loading: boolean;
  filters: EventFilters;
  deletingId?: string;
  emptyText?: ReactNode;
  ui?: UiConfig;
  onOpen: (e: EventRow) => void;
  onDelete: (e: EventRow) => void | Promise<void>;
  onFilterLabel: (label: string) => void;
}) {
  const { token } = theme.useToken();
  if (loading) {
    return (
      <Flex vertical gap={12}>
        {[0, 1, 2].map((i) => (
          <Card key={i} size="small">
            <Skeleton active paragraph={{ rows: 2 }} />
          </Card>
        ))}
      </Flex>
    );
  }

  if (events.length === 0) {
    return <>{emptyText ?? <Empty description="No events." />}</>;
  }

  const groups = groupByLabel(events);

  return (
    <Flex vertical gap={12} data-testid="events-summary-view">
      {total > events.length && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Summary groups show this page of {events.length} of {total} events; filter by a label to see all of them.
        </Typography.Text>
      )}
      {groups.map((group) => {
        const all = filters.labels.length === 1 && filters.labels[0] === group.label;
        return (
          <Card
            key={group.label}
            size="small"
            data-testid={`summary-group-${group.label}`}
            style={{ background: token.colorFillQuaternary, borderColor: token.colorBorderSecondary }}
            styles={{ body: { padding: "10px 12px" } }}
          >
            <Flex align="center" justify="space-between" gap={8} wrap style={{ marginBottom: 8 }}>
              <Space size={8} align="center" wrap>
                <Typography.Text strong style={{ fontSize: 16, textTransform: "capitalize" }}>
                  {group.label}
                </Typography.Text>
                <Tag style={{ marginInlineEnd: 0 }}>{group.events.length} on this page</Tag>
              </Space>
              <Button
                size="small"
                type="text"
                icon={<RightOutlined />}
                iconPosition="end"
                aria-label={`View all ${group.label} events`}
                disabled={all && filters.page === 1 && filters.size >= total}
                onClick={() => onFilterLabel(group.label)}
              >
                View all
              </Button>
            </Flex>
            <Flex gap={8} wrap align="center">
              {group.events.slice(0, 10).map((e) => (
                <div key={e.id} style={{ width: 132 }}>
                  <EventThumbnail
                    event={e}
                    fluid
                    width={132}
                    height={74}
                    ui={ui}
                    onOpen={() => onOpen(e)}
                  />
                  <Flex justify="space-between" align="center" gap={4} style={{ marginTop: 4 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 11 }} ellipsis>
                      {e.camera} · {timeAgo(e.start_time, Date.now() / 1000, ui)}
                    </Typography.Text>
                    <ConfirmDeleteButton
                      size="small"
                      type="text"
                      ariaLabel={`Delete ${e.label} event on ${e.camera}`}
                      loading={deletingId === e.id}
                      onConfirm={() => onDelete(e)}
                    >
                      Del
                    </ConfirmDeleteButton>
                  </Flex>
                </div>
              ))}
            </Flex>
          </Card>
        );
      })}
    </Flex>
  );
}

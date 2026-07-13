// The desktop card grid view: the same events as cards in 2..8 responsive
// columns, with a larger thumbnail, label/score/time overlays, details and the
// View/Delete actions.

import type { ReactNode } from "react";
import { Button, Card, Col, Empty, Flex, Row, Skeleton, Space, Tag, Typography } from "antd";
import { dateTimeOf, durationText, timeAgo, type UiConfig } from "./format";
import type { EventFilters } from "./filters";
import type { EventRow } from "./useEvents";
import EventThumbnail from "./EventThumbnail";
import ConfirmDeleteButton from "./ConfirmDelete";

// gridSpan picks the 24-column span that divides the row into `columns` cards.
export function gridSpan(columns: number): number {
  const c = Math.max(2, Math.min(8, Math.round(columns)));
  const spans: Record<number, number> = { 2: 12, 3: 8, 4: 6, 5: 4, 6: 4, 7: 3, 8: 3 };
  return spans[c] ?? 6;
}

export default function EventGridView({
  events,
  loading,
  filters,
  deletingId,
  emptyText,
  ui = {},
  onOpen,
  onDelete,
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
}) {
  if (loading) {
    return (
      <Row gutter={[12, 12]}>
        {Array.from({ length: Math.min(filters.columns, 4) }, (_, i) => (
          <Col key={i} xs={24} sm={12} md={gridSpan(filters.columns)}>
            <Card size="small">
              <Skeleton active paragraph={{ rows: 3 }} />
            </Card>
          </Col>
        ))}
      </Row>
    );
  }

  if (events.length === 0) {
    return <>{emptyText ?? <Empty description="No events." />}</>;
  }

  return (
    <Row gutter={[12, 12]} data-testid="events-grid" data-columns={filters.columns}>
      {events.map((e) => (
        <Col key={e.id} xs={24} sm={12} md={gridSpan(filters.columns)} data-grid-column={filters.columns}>
          <Card
            size="small"
            data-event-id={e.id}
            data-testid="event-grid-card"
            tabIndex={0}
            styles={{ body: { padding: 10 } }}
            aria-label={`${e.label} event on ${e.camera}`}
          >
            <Flex vertical gap={8}>
              <EventThumbnail
                event={e}
                fluid
                ui={ui}
                onOpen={() => onOpen(e)}
                showMeta
              />
              <Flex justify="space-between" align="baseline" gap={6}>
                <Typography.Text strong ellipsis style={{ fontSize: 14 }}>
                  {e.camera}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                  {timeAgo(e.start_time, Date.now() / 1000, ui)}
                </Typography.Text>
              </Flex>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {dateTimeOf(e.start_time, ui)} · {durationText(e)}
              </Typography.Text>
              <Space size={4} wrap>
                <Tag style={{ marginInlineEnd: 0 }}>{e.label}</Tag>
                {e.sub_label && (
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    {e.sub_label}
                  </Tag>
                )}
                {e.stationary && (
                  <Tag color="gold" style={{ marginInlineEnd: 0 }}>
                    stationary
                  </Tag>
                )}
                {e.end_time ? (
                  <Tag style={{ marginInlineEnd: 0 }}>ended</Tag>
                ) : (
                  <Tag color="green" style={{ marginInlineEnd: 0 }}>
                    going
                  </Tag>
                )}
              </Space>
              {(e.entered_zones?.length ?? 0) > 0 && (
                <Space size={4} wrap>
                  {e.entered_zones.map((z) => (
                    <Tag key={z} style={{ marginInlineEnd: 0 }}>
                      {z}
                    </Tag>
                  ))}
                </Space>
              )}
              <Flex justify="space-between" align="center" gap={6} wrap>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  score {Math.round(e.top_score * 100)}%
                </Typography.Text>
                <Space size={6}>
                  <Button size="small" type="primary" onClick={() => onOpen(e)}>
                    View
                  </Button>
                  <ConfirmDeleteButton
                    size="small"
                    loading={deletingId === e.id}
                    onConfirm={() => onDelete(e)}
                  >
                    Delete
                  </ConfirmDeleteButton>
                </Space>
              </Flex>
            </Flex>
          </Card>
        </Col>
      ))}
    </Row>
  );
}

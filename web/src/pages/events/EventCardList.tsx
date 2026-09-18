// The phone layout of the events list: one card per event, with the same
// details and actions as the table, and page controls underneath.

import type { ReactNode } from "react";
import { Button, Card, Col, Empty, Flex, Pagination, Row, Skeleton, Space, Tag, Typography } from "antd";
import { dateOf, durationText, percent, timeAgo, timeOf, type UiConfig } from "./format";
import type { EventFilters } from "./filters";
import type { EventRow } from "./useEvents";
import EventThumbnail from "./EventThumbnail";
import ConfirmDeleteButton from "./ConfirmDelete";

export default function EventCardList({
  events,
  total,
  loading,
  filters,
  ui = {},
  deletingId,
  emptyText,
  onOpen,
  onDelete,
  onPageChange,
}: {
  events: EventRow[];
  total: number;
  loading: boolean;
  filters: EventFilters;
  ui?: UiConfig;
  deletingId?: string;
  emptyText?: ReactNode;
  onOpen: (e: EventRow) => void;
  onDelete: (e: EventRow) => void | Promise<void>;
  onPageChange: (page: number, size: number) => void;
}) {
  if (loading) {
    return (
      <Row gutter={[12, 12]}>
        {[0, 1, 2, 3].map((i) => (
          <Col key={i} xs={24} sm={12}>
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

  const pageCount = Math.max(1, Math.ceil(total / filters.size));
  const current = Math.min(filters.page, pageCount);

  return (
    <>
      <Row gutter={[12, 12]}>
        {events.map((e) => {
          const zones = e.entered_zones?.length ? e.entered_zones : e.zones ?? [];
          return (
            <Col key={e.id} xs={24} sm={12}>
              <Card
                size="small"
                data-event-id={e.id}
                data-event-row="true"
                tabIndex={0}
                aria-label={`${e.label} event on ${e.camera}`}
                styles={{ body: { padding: 10 } }}
              >
                <Flex gap={10} align="flex-start">
                  <EventThumbnail event={e} ui={ui} onOpen={() => onOpen(e)} width={112} height={72} showMeta={false} />
                  <Flex vertical gap={4} style={{ minWidth: 0, flex: 1 }}>
                    <Flex justify="space-between" gap={6} align="baseline">
                      <Typography.Text strong ellipsis style={{ fontSize: 15 }}>
                        {e.camera}
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                        {timeOf(e.start_time, ui)}
                      </Typography.Text>
                    </Flex>
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                      {dateOf(e.start_time, ui)} · {durationText(e)} · {timeAgo(e.start_time, Date.now() / 1000, ui)}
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
                    {zones.length > 0 && (
                      <Space size={4} wrap>
                        {zones.map((z) => (
                          <Tag key={z} style={{ marginInlineEnd: 0 }}>
                            {z}
                          </Tag>
                        ))}
                      </Space>
                    )}
                    <Flex justify="space-between" align="center" gap={6} wrap style={{ marginTop: 2 }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        score {percent(e.top_score)}
                      </Typography.Text>
                      <Space size={6}>
                        <Button size="small" type="primary" onClick={() => onOpen(e)}>
                          View
                        </Button>
                        <ConfirmDeleteButton size="small" loading={deletingId === e.id} onConfirm={() => onDelete(e)}>
                          Delete
                        </ConfirmDeleteButton>
                      </Space>
                    </Flex>
                  </Flex>
                </Flex>
              </Card>
            </Col>
          );
        })}
      </Row>
      {total > 0 && (
        <Flex justify="center" style={{ marginTop: 14 }}>
          <Pagination
            size="small"
            current={current}
            pageSize={filters.size}
            total={total}
            showSizeChanger={false}
            onChange={(page) => onPageChange(page, filters.size)}
          />
        </Flex>
      )}
    </>
  );
}

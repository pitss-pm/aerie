// The desktop card grid view: the same events as cards in 2..8 responsive
// columns, with a larger thumbnail, label/score/time overlays, details, the
// View/Delete actions and server paging controls.

import type { ReactNode } from "react";
import { Button, Card, Empty, Flex, Pagination, Skeleton, Space, Tag, Typography } from "antd";
import { dateTimeOf, durationText, timeAgo, type UiConfig } from "./format";
import { DEFAULT_COLUMNS, MAX_COLUMNS, MIN_COLUMNS, PAGE_SIZES, type EventFilters } from "./filters";
import type { EventRow } from "./useEvents";
import EventThumbnail from "./EventThumbnail";
import ConfirmDeleteButton from "./ConfirmDelete";

// gridSpan is kept for callers that still map the 24 column grid. The grid
// view itself uses a true N column CSS grid so 2..8 all render exactly N cards.
export function gridSpan(columns: number): number {
  const c = Math.max(2, Math.min(8, Math.round(columns)));
  const spans: Record<number, number> = { 2: 12, 3: 8, 4: 6, 5: 4, 6: 4, 7: 3, 8: 3 };
  return spans[c] ?? 6;
}

export function gridColumns(columns: number): number {
  const n = Number.isFinite(columns) ? Math.round(columns) : DEFAULT_COLUMNS;
  return Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, n));
}

export function gridTemplateColumns(columns: number): string {
  return `repeat(${gridColumns(columns)}, minmax(0, 1fr))`;
}

export default function EventGridView({
  events,
  total,
  loading,
  filters,
  deletingId,
  emptyText,
  ui = {},
  onOpen,
  onDelete,
  onPageChange,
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
  onPageChange?: (page: number, size: number) => void;
}) {
  const columns = gridColumns(filters.columns);
  const columnsStyle = { display: "grid", gridTemplateColumns: gridTemplateColumns(columns), gap: 12 } as const;

  if (loading) {
    return (
      <div data-testid="events-grid-loading" style={columnsStyle}>
        {Array.from({ length: Math.min(columns, 4) }, (_, i) => (
          <Card key={i} size="small">
            <Skeleton active paragraph={{ rows: 3 }} />
          </Card>
        ))}
      </div>
    );
  }

  if (events.length === 0) {
    return <>{emptyText ?? <Empty description="No events." />}</>;
  }

  const pageCount = Math.max(1, Math.ceil(total / filters.size));
  const current = Math.min(Math.max(1, filters.page), pageCount);

  return (
    <>
      <div data-testid="events-grid" data-columns={columns} style={columnsStyle}>
        {events.map((e) => (
          <div key={e.id} data-grid-column={columns}>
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
          </div>
        ))}
      </div>
      {total > 0 && (
        <Flex justify="center" style={{ marginTop: 14 }}>
          <Pagination
            size="small"
            current={current}
            pageSize={filters.size}
            total={total}
            showSizeChanger
            pageSizeOptions={PAGE_SIZES.map(String)}
            showTotal={(n, range) => (n > 0 ? `${range[0]}–${range[1]} of ${n} events` : "")}
            onChange={(page, pageSize) => onPageChange?.(page, pageSize)}
          />
        </Flex>
      )}
    </>
  );
}

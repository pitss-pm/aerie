// The desktop events table: sortable columns, thumbnails, state and actions,
// with controlled sorting and server-driven pagination.

import type { ReactNode } from "react";
import { Button, Empty, Flex, Skeleton, Space, Table, Tag, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { TablePaginationConfig } from "antd/es/table";
import type { SorterResult } from "antd/es/table/interface";
import {
  DEFAULT_SORT,
  PAGE_SIZES,
  sortValue,
  type EventFilters,
  type EventSort,
  type SortField,
  type SortOrder,
} from "./filters";
import { dateTimeOf, durationText, percent, type UiConfig } from "./format";
import type { EventRow } from "./useEvents";
import EventThumbnail from "./EventThumbnail";
import ConfirmDeleteButton from "./ConfirmDelete";

const SORT_FIELDS: SortField[] = ["time", "score", "camera", "label"];

export default function EventTable({
  events,
  total,
  loading,
  filters,
  ui = {},
  deletingId,
  emptyText,
  onOpen,
  onDelete,
  onSortChange,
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
  onSortChange: (sort: EventSort) => void;
  onPageChange: (page: number, size: number) => void;
}) {
  const { token } = theme.useToken();
  const pageCount = Math.max(1, Math.ceil(total / filters.size));
  const current = Math.min(filters.page, pageCount);

  const orderOf = (field: SortField) => {
    if (filters.sort.field !== field) return null;
    return filters.sort.order === "asc" ? ("ascend" as const) : ("descend" as const);
  };

  const columns: ColumnsType<EventRow> = [
    {
      title: "Picture",
      dataIndex: "id",
      key: "picture",
      width: 148,
      render: (_: string, e) => <EventThumbnail event={e} ui={ui} showMeta={false} onOpen={() => onOpen(e)} />,
    },
    {
      title: "Time",
      dataIndex: "start_time",
      key: "time",
      width: 240,
      sorter: true,
      sortOrder: orderOf("time"),
      sortDirections: ["descend", "ascend"],
      render: (t: number, e) => (
        <Flex vertical gap={2}>
          <span style={{ whiteSpace: "nowrap" }}>{dateTimeOf(t, ui)}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {durationText(e)}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: "Camera",
      dataIndex: "camera",
      key: "camera",
      width: 150,
      ellipsis: true,
      sorter: true,
      sortOrder: orderOf("camera"),
      sortDirections: ["ascend", "descend"],
      render: (c: string) => (
        <Typography.Text strong title={c} style={{ whiteSpace: "nowrap" }}>
          {c}
        </Typography.Text>
      ),
    },
    {
      title: "Label",
      dataIndex: "label",
      key: "label",
      sorter: true,
      sortOrder: orderOf("label"),
      sortDirections: ["ascend", "descend"],
      render: (l: string, e) => (
        <Space size={4} wrap>
          <Tag style={{ marginInlineEnd: 0 }}>{l}</Tag>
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
        </Space>
      ),
    },
    {
      title: "Zones",
      dataIndex: "entered_zones",
      key: "zones",
      render: (zones: string[] | null | undefined) =>
        zones && zones.length > 0 ? (
          <Space size={4} wrap>
            {zones.map((z) => (
              <Tag key={z} style={{ marginInlineEnd: 0 }}>
                {z}
              </Tag>
            ))}
          </Space>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: "Score",
      dataIndex: "top_score",
      key: "score",
      sorter: true,
      sortOrder: orderOf("score"),
      sortDirections: ["descend", "ascend"],
      render: (s: number) => {
        const pct = Math.max(0, Math.min(100, Math.round((s ?? 0) * 100)));
        return (
          <Flex vertical gap={4} style={{ minWidth: 68 }}>
            <span>{percent(s ?? 0)}</span>
            <div
              aria-hidden
              style={{
                height: 4,
                width: 64,
                borderRadius: 2,
                background: token.colorFillSecondary,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${pct}%`,
                  background: pct >= 80 ? token.colorSuccess : pct >= 50 ? token.colorPrimary : token.colorWarning,
                }}
              />
            </div>
          </Flex>
        );
      },
    },
    {
      title: "State",
      dataIndex: "end_time",
      key: "state",
      render: (t: number | null | undefined) =>
        t ? (
          "ended"
        ) : (
          <Tag color="green" style={{ marginInlineEnd: 0 }}>
            going
          </Tag>
        ),
    },
    {
      title: "",
      key: "actions",
      width: 160,
      render: (_: unknown, e) => (
        <Space size={4}>
          <Button size="small" onClick={() => onOpen(e)}>
            View
          </Button>
          <ConfirmDeleteButton size="small" loading={deletingId === e.id} onConfirm={() => onDelete(e)}>
            Delete
          </ConfirmDeleteButton>
        </Space>
      ),
    },
  ];

  const empty = loading ? (
    <div style={{ padding: "20px 16px", textAlign: "left" }}>
      <Skeleton active paragraph={{ rows: 3 }} />
    </div>
  ) : (
    (emptyText ?? <Empty description="No events." />)
  );

  const handleChange = (
    pagination: TablePaginationConfig,
    _filters: unknown,
    sorter: SorterResult<EventRow> | SorterResult<EventRow>[],
  ) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const key = String(s?.columnKey ?? s?.field ?? "");
    let next: EventSort = { ...DEFAULT_SORT };
    if (s?.order && SORT_FIELDS.includes(key as SortField)) {
      next = { field: key as SortField, order: s.order === "ascend" ? "asc" : ("desc" as SortOrder) };
    }
    if (sortValue(next) !== sortValue(filters.sort)) {
      onSortChange(next);
    } else if (pagination.current !== current || pagination.pageSize !== filters.size) {
      onPageChange(pagination.current ?? 1, pagination.pageSize ?? filters.size);
    }
  };

  return (
    <Table<EventRow>
      rowKey="id"
      size="middle"
      loading={loading}
      columns={columns}
      dataSource={events}
      scroll={{ x: 1180 }}
      locale={{ emptyText: empty }}
      onRow={(e) => ({
        tabIndex: 0,
        "data-event-id": e.id,
        "data-event-row": "true",
        "aria-label": `${e.label} event on ${e.camera}`,
      })}
      onChange={handleChange}
      pagination={{
        current,
        pageSize: filters.size,
        total,
        showSizeChanger: true,
        pageSizeOptions: PAGE_SIZES.map(String),
        showTotal: (n, range) => (n > 0 ? `${range[0]}–${range[1]} of ${n} events` : ""),
      }}
    />
  );
}

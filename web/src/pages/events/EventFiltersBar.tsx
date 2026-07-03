// The Events filters: camera, label, zone, sub-label, minimum score, a
// date/time range with quick presets, and removable chips for what is active.

import type { ReactNode } from "react";
import { Button, Card, Col, DatePicker, Flex, Row, Select, Tag, Typography, theme } from "antd";
import { ClearOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import {
  MIN_SCORES,
  filterChips,
  hasActiveFilters,
  type EventFilters,
  type FilterChip,
} from "./filters";
import type { FilterOptions } from "./useEventOptions";

type RangeValue = [Dayjs | null, Dayjs | null] | null;

// Field puts a visible name above one control.
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
      {children}
    </label>
  );
}

function rangePresets(): { label: string; value: [Dayjs, Dayjs] }[] {
  const now = dayjs();
  const yesterday = now.subtract(1, "day");
  return [
    { label: "Last hour", value: [now.subtract(1, "hour"), now] },
    { label: "Last 6 hours", value: [now.subtract(6, "hour"), now] },
    { label: "Last 24 hours", value: [now.subtract(24, "hour"), now] },
    { label: "Last 7 days", value: [now.subtract(7, "day"), now] },
    { label: "Today", value: [now.startOf("day"), now] },
    { label: "Yesterday", value: [yesterday.startOf("day"), yesterday.endOf("day")] },
  ];
}

export default function EventFiltersBar({
  filters,
  options,
  onPatch,
  onClear,
  onRemoveChip,
  onNeedOptions,
}: {
  filters: EventFilters;
  options: FilterOptions;
  onPatch: (patch: Partial<EventFilters>) => void;
  onClear: () => void;
  onRemoveChip: (chip: FilterChip) => void;
  onNeedOptions: () => void;
}) {
  const { token } = theme.useToken();
  const active = hasActiveFilters(filters);
  const chips = filterChips(filters);
  const range: RangeValue = [
    filters.after !== undefined ? dayjs.unix(filters.after) : null,
    filters.before !== undefined ? dayjs.unix(filters.before) : null,
  ];
  const openOptions = (open: boolean) => {
    if (open) onNeedOptions();
  };
  const listSelect = { showSearch: true, optionFilterProp: "label", allowClear: true, maxTagCount: "responsive" as const };

  return (
    <Card size="small">
      <Row gutter={[12, 12]} align="bottom">
        <Col xs={12} sm={12} md={8} lg={4} xl={3}>
          <Field label="Camera">
            <Select
              {...listSelect}
              mode="multiple"
              placeholder="All cameras"
              aria-label="Filter by camera"
              style={{ width: "100%" }}
              value={filters.cameras}
              onChange={(v) => onPatch({ cameras: v })}
              onOpenChange={openOptions}
              options={options.cameras.map((c) => ({ value: c, label: c }))}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={3}>
          <Field label="Label">
            <Select
              {...listSelect}
              mode="multiple"
              placeholder="All labels"
              aria-label="Filter by label"
              style={{ width: "100%" }}
              value={filters.labels}
              onChange={(v) => onPatch({ labels: v })}
              onOpenChange={openOptions}
              options={options.labels.map((l) => ({ value: l, label: l }))}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={3}>
          <Field label="Zone">
            <Select
              {...listSelect}
              mode="multiple"
              placeholder="All zones"
              aria-label="Filter by zone"
              style={{ width: "100%" }}
              value={filters.zones}
              onChange={(v) => onPatch({ zones: v })}
              onOpenChange={openOptions}
              notFoundContent="No zones seen yet"
              options={options.zones.map((z) => ({ value: z, label: z }))}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={3}>
          <Field label="Sub-label">
            <Select
              {...listSelect}
              mode="multiple"
              placeholder="All sub-labels"
              aria-label="Filter by sub-label"
              style={{ width: "100%" }}
              value={filters.subLabels}
              onChange={(v) => onPatch({ subLabels: v })}
              onOpenChange={openOptions}
              notFoundContent="No sub-labels seen yet"
              options={options.subLabels.map((s) => ({ value: s, label: s }))}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={3}>
          <Field label="Min score">
            <Select
              allowClear
              placeholder="Any score"
              aria-label="Minimum score"
              style={{ width: "100%" }}
              value={filters.minScore}
              onChange={(v) => onPatch({ minScore: v })}
              options={MIN_SCORES.map((s) => ({ value: s, label: `≥ ${Math.round(s * 100)}%` }))}
            />
          </Field>
        </Col>
        <Col xs={24} sm={24} md={16} lg={5} xl={6}>
          <Field label="Time range">
            <DatePicker.RangePicker
              showTime={{ format: "HH:mm" }}
              format="YYYY-MM-DD HH:mm"
              placeholder={["From", "To"]}
              allowEmpty={[true, true]}
              presets={rangePresets()}
              style={{ width: "100%" }}
              value={range}
              onChange={(next) => {
                onPatch({
                  after: next?.[0] ? next[0].unix() : undefined,
                  before: next?.[1] ? next[1].unix() : undefined,
                });
              }}
            />
          </Field>
        </Col>
        <Col xs={24} lg={3} xl={3}>
          <Button block icon={<ClearOutlined />} disabled={!active} onClick={onClear}>
            Clear filters
          </Button>
        </Col>
      </Row>

      {chips.length > 0 && (
        <Flex
          gap={6}
          wrap
          align="center"
          style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${token.colorBorderSecondary}` }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12, marginRight: 2 }}>
            Active filters
          </Typography.Text>
          {chips.map((chip) => (
            <Tag
              key={chip.key}
              color="processing"
              closable={{ "aria-label": `Remove ${chip.label}` }}
              onClose={(e) => {
                e.preventDefault();
                onRemoveChip(chip);
              }}
              style={{ marginInlineEnd: 0 }}
            >
              {chip.label}
            </Tag>
          ))}
        </Flex>
      )}
    </Card>
  );
}

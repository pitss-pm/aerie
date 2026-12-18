// The Events filters: camera (and camera groups), face, label, zone,
// sub-label, score range, clip/snapshot existence, a date/time range with
// quick presets, the activity calendar with day navigation, and removable
// chips for what is active.

import type { ReactNode } from "react";
import { useState } from "react";
import {
  Button,
  Card,
  Col,
  DatePicker,
  Flex,
  InputNumber,
  Popover,
  Row,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import { CalendarOutlined, ClearOutlined, LeftOutlined, RightOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import {
  filterChips,
  hasActiveFilters,
  rangeToBounds,
  type EventFilters,
  type FilterChip,
} from "./filters";
import { addDays, dayBoundsFor, dayOf, dayRangeLabel, timeOf, type UiConfig } from "./format";
import type { FilterOptions } from "./useEventOptions";
import { useEventCalendar } from "./useEventCalendar";
import { useFaceOptions } from "./useFaceOptions";
import EventActivityCalendar, { selectedCalendarDay } from "./EventActivityCalendar";

type RangeValue = [Dayjs | null, Dayjs | null] | null;
type BoolChoice = "yes" | "no" | undefined;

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

export function rangePresets(now = dayjs()): { label: string; value: [Dayjs, Dayjs] }[] {
  const today = now.startOf("day");
  const yesterday = now.subtract(1, "day");
  return [
    { label: "Last hour", value: [now.subtract(1, "hour"), now] },
    { label: "Last 6 hours", value: [now.subtract(6, "hour"), now] },
    { label: "Last 24 hours", value: [now.subtract(24, "hour"), now] },
    { label: "Last 7 days", value: [now.subtract(7, "day"), now] },
    { label: "Today", value: [today, today.endOf("day")] },
    { label: "Yesterday", value: [yesterday.startOf("day"), yesterday.endOf("day")] },
  ];
}

const boolOptions = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

function boolChoice(v: boolean | undefined): BoolChoice {
  return v === undefined ? undefined : v ? "yes" : "no";
}

function choiceBool(v: BoolChoice | string | null | undefined): boolean | undefined {
  if (v === "yes") return true;
  if (v === "no") return false;
  return undefined;
}

function scoreInput(v: number, kind: "min" | "max"): number | undefined {
  if (!Number.isFinite(v)) return undefined;
  const clamped = Math.max(0, Math.min(100, v));
  if (kind === "min") return clamped <= 0 ? undefined : clamped / 100;
  return clamped >= 100 ? undefined : clamped / 100;
}

function withSelected(options: string[], selected: string[]): string[] {
  const missing = selected.filter((v) => !options.includes(v));
  return missing.length === 0 ? options : [...options, ...missing].sort((a, b) => a.localeCompare(b));
}

export default function EventFiltersBar({
  filters,
  options,
  ui = {},
  now,
  onPatch,
  onClear,
  onRemoveChip,
  onNeedOptions,
}: {
  filters: EventFilters;
  options: FilterOptions;
  ui?: UiConfig;
  now?: () => number;
  onPatch: (patch: Partial<EventFilters>) => void;
  onClear: () => void;
  onRemoveChip: (chip: FilterChip) => void;
  onNeedOptions: () => void;
}) {
  const { token } = theme.useToken();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendar = useEventCalendar(
    calendarOpen,
    { cameras: filters.cameras, labels: filters.labels, zones: filters.zones, groups: filters.groups },
    ui,
  );
  const active = hasActiveFilters(filters);
  const { faces, loading: facesLoading } = useFaceOptions();
  const activeFace = filters.face ? faces.find((f) => f.id === filters.face) : undefined;
  const faceName = activeFace?.name;
  const faceOptions =
    filters.face && !activeFace
      ? [{ value: filters.face, label: "Unknown" }]
      : faces.map((f) => ({ value: f.id, label: f.name }));
  const chips = filterChips(filters, ui, faceName);
  const nowSec = () => (now ? now() : Math.floor(Date.now() / 1000));
  const range: RangeValue = [
    filters.after !== undefined ? dayjs.unix(filters.after) : null,
    filters.before !== undefined ? dayjs.unix(filters.before) : null,
  ];
  const openOptions = (open: boolean) => {
    if (open) onNeedOptions();
  };
  const listSelect = { showSearch: true, optionFilterProp: "label", allowClear: true, maxTagCount: "responsive" as const };

  const cameras = withSelected(options.cameras, filters.cameras);
  const groups = withSelected(options.groups, filters.groups);
  const cameraOptions = (
    groups.length > 0
      ? [
          {
            label: "Camera groups",
            options: groups.map((g) => ({ value: `group:${g}`, label: `Group: ${g}` })),
          },
          {
            label: "Cameras",
            options: cameras.map((c) => ({ value: `camera:${c}`, label: c })),
          },
        ]
      : cameras.map((c) => ({ value: `camera:${c}`, label: c }))
  ) as { label?: string; value?: string; options?: { value: string; label: string }[] }[];
  const cameraValue = [
    ...filters.cameras.map((c) => `camera:${c}`),
    ...filters.groups.map((g) => `group:${g}`),
  ];
  const onCameraChange = (values?: string[]) => {
    const camerasPicked: string[] = [];
    const groupsPicked: string[] = [];
    for (const v of values ?? []) {
      if (v.startsWith("group:")) groupsPicked.push(v.slice("group:".length));
      else if (v.startsWith("camera:")) camerasPicked.push(v.slice("camera:".length));
      else camerasPicked.push(v);
    }
    onPatch({ cameras: camerasPicked, groups: groupsPicked });
  };

  const labels = withSelected(options.labels, filters.labels);
  const zones = withSelected(options.zones, filters.zones);
  const subLabels = withSelected(options.subLabels, filters.subLabels);

  const today = dayOf(nowSec(), ui);
  const dayLabel = dayRangeLabel(filters, ui);
  const selectedDay = selectedCalendarDay(filters, ui);
  const baseDay =
    selectedDay ??
    (filters.after !== undefined
      ? dayOf(filters.after, ui)
      : filters.before !== undefined
        ? dayOf(filters.before, ui)
        : today);
  const nextDisabled = baseDay >= today;
  const shiftDay = (delta: number) => {
    const target = addDays(baseDay, delta);
    if (delta > 0 && target > today) return;
    onPatch(dayBoundsFor(target, ui));
  };

  const calendarContent = (
    <EventActivityCalendar
      days={calendar.days}
      selectedDay={selectedDay}
      loading={calendar.loading}
      error={calendar.error}
      ui={ui}
      today={today}
      onSelectDay={(day) => {
        onPatch(dayBoundsFor(day, ui));
        setCalendarOpen(false);
      }}
      onLast24Hours={() => {
        const at = nowSec();
        onPatch({ after: at - 24 * 3600, before: at });
        setCalendarOpen(false);
      }}
      onAllTime={() => {
        onPatch({ after: undefined, before: undefined });
        setCalendarOpen(false);
      }}
    />
  );

  return (
    <Card size="small">
      <Row gutter={[12, 12]} align="bottom">
        <Col xs={12} sm={12} md={8} lg={4} xl={4}>
          <Field label="Camera">
            <Select
              {...listSelect}
              mode="multiple"
              placeholder="All cameras"
              aria-label="Filter by camera"
              popupMatchSelectWidth={false}
              style={{ width: "100%" }}
              value={cameraValue}
              onChange={onCameraChange}
              onOpenChange={openOptions}
              options={cameraOptions}
            />
          </Field>
        </Col>
        {(faces.length > 0 || filters.face) && (
          <Col xs={12} sm={12} md={8} lg={3} xl={3}>
            <Field label="Face">
              <Select
                showSearch
                allowClear
                optionFilterProp="label"
                placeholder="Any face"
                aria-label="Filter by face"
                style={{ width: "100%" }}
                value={filters.face}
                onChange={(v?: string) => onPatch({ face: v || undefined })}
                options={faceOptions}
                loading={facesLoading}
                notFoundContent={facesLoading ? "Loading faces…" : "No faces in the library"}
              />
            </Field>
          </Col>
        )}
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
              options={labels.map((l) => ({ value: l, label: l }))}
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
              options={zones.map((z) => ({ value: z, label: z }))}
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
              popupMatchSelectWidth={false}
              style={{ width: "100%" }}
              value={filters.subLabels}
              onChange={(v) => onPatch({ subLabels: v })}
              onOpenChange={openOptions}
              notFoundContent="No sub-labels seen yet"
              options={subLabels.map((s) => ({ value: s, label: s }))}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={2}>
          <Field label="Min score">
            <InputNumber
              aria-label="Minimum score"
              placeholder="Any"
              min={0}
              max={100}
              step={5}
              suffix="%"
              style={{ width: "100%" }}
              value={filters.minScore !== undefined ? Math.round(filters.minScore * 100) : null}
              onChange={(v) => onPatch({ minScore: v == null ? undefined : scoreInput(Number(v), "min") })}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={2}>
          <Field label="Max score">
            <InputNumber
              aria-label="Maximum score"
              placeholder="Any"
              min={0}
              max={100}
              step={5}
              suffix="%"
              style={{ width: "100%" }}
              value={filters.maxScore !== undefined ? Math.round(filters.maxScore * 100) : null}
              onChange={(v) => onPatch({ maxScore: v == null ? undefined : scoreInput(Number(v), "max") })}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={2}>
          <Field label="Has clip">
            <Select
              allowClear
              placeholder="Any"
              aria-label="Has clip"
              style={{ width: "100%" }}
              value={boolChoice(filters.hasClip)}
              onChange={(v) => onPatch({ hasClip: choiceBool(v) })}
              options={boolOptions}
            />
          </Field>
        </Col>
        <Col xs={12} sm={12} md={8} lg={3} xl={2}>
          <Field label="Has snapshot">
            <Select
              allowClear
              placeholder="Any"
              aria-label="Has snapshot"
              style={{ width: "100%" }}
              value={boolChoice(filters.hasSnapshot)}
              onChange={(v) => onPatch({ hasSnapshot: choiceBool(v) })}
              options={boolOptions}
            />
          </Field>
        </Col>
        <Col xs={24} sm={24} md={16} lg={10} xl={10}>
          <Field label="Time range">
            <DatePicker.RangePicker
              aria-label="Time range"
              showTime={{ format: "HH:mm", defaultValue: [dayjs().startOf("day"), dayjs().endOf("day")] }}
              format={ui.time_format === "12hour" ? "YYYY-MM-DD hh:mm A" : "YYYY-MM-DD HH:mm"}
              placeholder={["Start date", "End date"]}
              allowEmpty={[true, true]}
              presets={rangePresets()}
              style={{ width: "100%" }}
              value={range}
              onChange={(next) => {
                const bounds = rangeToBounds(
                  next?.[0] ? next[0].unix() : undefined,
                  next?.[1] ? next[1].unix() : undefined,
                );
                onPatch({ after: bounds.after, before: bounds.before });
              }}
            />
          </Field>
        </Col>
      </Row>

      <Flex gap={8} wrap align="center" style={{ marginTop: 10 }}>
        <Space.Compact>
          <Tooltip title="Previous day">
            <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => shiftDay(-1)} />
          </Tooltip>
          <Popover
            open={calendarOpen}
            onOpenChange={setCalendarOpen}
            trigger="click"
            title="Activity"
            content={calendarContent}
            placement="bottomLeft"
          >
            <Button icon={<CalendarOutlined />} aria-label={`Pick a day (${dayLabel})`}>
              {dayLabel}
            </Button>
          </Popover>
          <Tooltip title={nextDisabled ? "No future days" : "Next day"}>
            <span>
              <Button
                icon={<RightOutlined />}
                aria-label="Next day"
                title={nextDisabled ? "No future days" : "Next day"}
                disabled={nextDisabled}
                onClick={() => shiftDay(1)}
              />
            </span>
          </Tooltip>
        </Space.Compact>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {filters.after !== undefined || filters.before !== undefined
            ? `Showing ${filters.after !== undefined ? timeOf(filters.after, ui) : "…"} – ${
                filters.before !== undefined ? timeOf(filters.before, ui) : "…"
              }`
            : "Showing all retained days"}
        </Typography.Text>
        <span style={{ flex: 1 }} />
        <Button icon={<ClearOutlined />} disabled={!active} onClick={onClear}>
          Clear filters
        </Button>
      </Flex>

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

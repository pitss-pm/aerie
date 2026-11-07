// The activity calendar in the Events filter bar: month view with markers for
// days that have events or recordings, plus quick choices for the last 24
// hours and all time. Selecting a day filters the list to that day.

import { Button, Calendar, Flex, Space, Spin, theme } from "antd";
import dayjs from "dayjs";
import { dayBoundsFor, dayOf, type UiConfig } from "./format";
import type { CalendarDay } from "./useEventCalendar";

export default function EventActivityCalendar({
  days,
  selectedDay,
  loading,
  error,
  ui = {},
  today,
  onSelectDay,
  onLast24Hours,
  onAllTime,
}: {
  days: Record<string, CalendarDay>;
  selectedDay?: string;
  loading?: boolean;
  error?: string;
  ui?: UiConfig;
  // Configured-zone calendar day (YYYY-MM-DD); defaults to today in ui.timezone.
  today?: string;
  onSelectDay: (day: string) => void;
  onLast24Hours: () => void;
  onAllTime: () => void;
}) {
  const { token } = theme.useToken();
  const todayDay = today ?? dayOf(Date.now() / 1000, ui);
  return (
    <div data-testid="event-activity-calendar" style={{ width: 300 }}>
      <Flex justify="space-between" align="center" gap={8} style={{ marginBottom: 8 }}>
        <Space size={4} wrap>
          <Button size="small" type="primary" ghost onClick={onLast24Hours}>
            Last 24 hours
          </Button>
          <Button size="small" onClick={onAllTime}>
            All time
          </Button>
        </Space>
        {loading && <Spin size="small" aria-label="Loading calendar activity" />}
      </Flex>
      {error && (
        <div role="alert" style={{ color: token.colorError, fontSize: 12, marginBottom: 6 }}>
          Activity could not be read: {error}
        </div>
      )}
      <Calendar
        fullscreen={false}
        value={selectedDay ? dayjs(selectedDay) : dayjs(todayDay)}
        disabledDate={(d) => d.format("YYYY-MM-DD") > todayDay}
        onSelect={(d, info) => {
          if (info.source === "date") onSelectDay(d.format("YYYY-MM-DD"));
        }}
        fullCellRender={(current, info) => {
          if (info.type !== "date") return info.originNode;
          const day = current.format("YYYY-MM-DD");
          const data = days[day];
          const events = data?.events ?? 0;
          const recordings = !!data?.recordings;
          const isToday = day === todayDay;
          return (
            <div
              className={`ant-picker-cell-inner ant-picker-calendar-date${
                isToday ? " ant-picker-calendar-date-today" : ""
              }`}
              data-calendar-day={day}
              data-calendar-events={events}
              data-calendar-recordings={recordings ? "true" : "false"}
              style={{ position: "relative" }}
            >
              <div className="ant-picker-calendar-date-value">
                {String(current.date()).padStart(2, "0")}
              </div>
              <div
                className="ant-picker-calendar-date-content"
                style={{
                  height: 26,
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "center",
                  gap: 3,
                  paddingTop: 2,
                }}
              >
                {events > 0 && (
                  <span
                    data-marker="events"
                    title={`${events} event${events === 1 ? "" : "s"}`}
                    style={{
                      minWidth: 16,
                      height: 16,
                      padding: "0 4px",
                      borderRadius: 8,
                      background: token.colorPrimary,
                      color: token.colorTextLightSolid,
                      fontSize: 10,
                      lineHeight: "16px",
                      textAlign: "center",
                      fontWeight: 600,
                    }}
                  >
                    {events}
                  </span>
                )}
                {recordings && (
                  <span
                    data-marker="recordings"
                    title="Has recordings"
                    aria-label="Has recordings"
                    style={{
                      width: 7,
                      height: 7,
                      marginTop: 5,
                      borderRadius: "50%",
                      background: token.colorWarning,
                      display: "inline-block",
                    }}
                  />
                )}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

export function selectedCalendarDay(
  filters: { after?: number; before?: number },
  ui: UiConfig = {},
): string | undefined {
  if (filters.after === undefined) return undefined;
  const day = dayOf(filters.after, ui);
  const bounds = dayBoundsFor(day, ui);
  return filters.after === bounds.after ? day : undefined;
}

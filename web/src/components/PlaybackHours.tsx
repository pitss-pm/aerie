// PlaybackHours is the day at a glance: 24 hour cells colored by how much was
// recorded, with markers for motion and events. Picking an hour plays it.

import { useMemo } from "react";
import { Tooltip, theme } from "antd";
import { length, type SummaryHour } from "../lib/playback";

type Props = {
  hours: SummaryHour[];
  selectedHour: number | null;
  onPick: (hour: number) => void;
};

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function PlaybackHours({ hours, selectedHour, onPick }: Props) {
  const { token } = theme.useToken();
  const byHour = useMemo(() => {
    const map = new Map<string, SummaryHour>();
    for (const h of hours) map.set(h.hour, h);
    return map;
  }, [hours]);

  return (
    <div>
      <style>{`
        .pb-hour { transition: filter .15s ease; }
        .pb-hour:hover { filter: brightness(1.12); }
        .pb-hour:focus-visible { outline: 2px solid ${token.colorPrimary}; outline-offset: 1px; }
      `}</style>
      <div
        role="group"
        aria-label="Recording availability by hour"
        style={{ display: "grid", gridTemplateColumns: "repeat(24, minmax(0, 1fr))", gap: 2 }}
      >
        {Array.from({ length: 24 }, (_, hour) => {
          const info = byHour.get(String(hour).padStart(2, "0"));
          const duration = info?.duration ?? 0;
          const motion = info?.motion ?? 0;
          const events = info?.events ?? 0;
          const active = selectedHour === hour;
          const label = `${pad(hour)} – ${pad(hour + 1)}: ${duration > 0 ? `${length(duration)} recorded` : "no recordings"}${
            motion > 0 ? `, ${motion} motion` : ""
          }${events > 0 ? `, ${events} ${events === 1 ? "event" : "events"}` : ""}`;
          const fill = Math.max(15, Math.min(100, (duration / 3600) * 100));
          return (
            <Tooltip
              key={hour}
              title={
                <div>
                  <div>
                    {pad(hour)} – {pad(hour + 1)}
                  </div>
                  <div style={{ opacity: 0.8 }}>{duration > 0 ? `${length(duration)} recorded` : "No recordings"}</div>
                  {motion > 0 && <div style={{ opacity: 0.8 }}>{motion} motion</div>}
                  {events > 0 && <div style={{ opacity: 0.8 }}>{events} events</div>}
                </div>
              }
            >
              <button
                type="button"
                className="pb-hour"
                aria-label={label}
                aria-pressed={active}
                onClick={() => onPick(hour)}
                style={{
                  position: "relative",
                  height: 36,
                  padding: 0,
                  border: active ? `1px solid ${token.colorPrimary}` : `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: 4,
                  background: token.colorFillQuaternary,
                  cursor: "pointer",
                  overflow: "hidden",
                  minWidth: 0,
                }}
              >
                {duration > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: `${fill}%`,
                      background: token.colorPrimary,
                      opacity: active ? 0.85 : 0.5,
                      borderRadius: 2,
                    }}
                  />
                )}
                {motion > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      left: 2,
                      top: 2,
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: token.colorWarning,
                    }}
                  />
                )}
                {events > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      right: 2,
                      top: 2,
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: token.colorError,
                    }}
                  />
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>
      <div style={{ position: "relative", height: 16, marginTop: 4 }}>
        {[0, 6, 12, 18, 24].map((h) => (
          <span
            key={h}
            aria-hidden
            style={{
              position: "absolute",
              left: `${(h / 24) * 100}%`,
              transform: h === 0 ? undefined : h === 24 ? "translateX(-100%)" : "translateX(-50%)",
              fontSize: 11,
              color: token.colorTextTertiary,
              whiteSpace: "nowrap",
            }}
          >
            {pad(h)}
          </span>
        ))}
      </div>
    </div>
  );
}

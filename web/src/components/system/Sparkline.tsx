// A small, dependency-free sparkline that draws one or more series with a
// shared scale. Unknown samples are gaps, and an all-unknown series shows an
// honest placeholder instead of a made-up line.
import { useId } from "react";
import { theme } from "antd";
import { isNumber, sparklinePath } from "../../lib/spark";

export type SparkSeries = {
  name?: string;
  values: (number | null | undefined)[];
  color?: string;
};

type Props = {
  series: SparkSeries[];
  height?: number;
  ariaLabel: string;
  emptyText?: string;
  zeroBased?: boolean;
};

const W = 100;
const H = 32;

export default function Sparkline({ series, height = 44, ariaLabel, emptyText = "No samples yet", zeroBased = true }: Props) {
  const { token } = theme.useToken();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const palette = [token.colorPrimary, token.colorInfo, token.colorWarning, token.colorSuccess];
  const colored = series.map((s, i) => ({ ...s, color: s.color ?? palette[i % palette.length] }));
  const visible = colored.filter((s) => s.values.some(isNumber));
  const all = visible.flatMap((s) => s.values.filter(isNumber));

  if (all.length === 0) {
    return (
      <div
        className="sys-spark-empty"
        role="img"
        aria-label={ariaLabel}
        style={{ height, background: token.colorFillQuaternary, color: token.colorTextTertiary }}
      >
        {emptyText}
      </div>
    );
  }

  const dataMin = Math.min(...all);
  const dataMax = Math.max(...all);
  const min = zeroBased && dataMin >= 0 ? 0 : dataMin;
  let max = dataMax;
  if (max <= min) max = min + Math.max(Math.abs(min) * 0.25, 1);
  else max = max + (max - min) * 0.12;

  const drawn = visible
    .map((s) => ({ series: s, geo: sparklinePath(s.values, { width: W, height: H, pad: 4, min, max }) }))
    .filter((d): d is { series: (typeof visible)[number]; geo: NonNullable<ReturnType<typeof sparklinePath>> } => d.geo !== null);

  return (
    <div className="sys-spark-wrap">
      {visible.length > 1 && (
        <div className="sys-spark-legend" style={{ color: token.colorTextSecondary }}>
          {visible.map((s, i) =>
            s.name ? (
              <span key={`${s.name}-${i}`} className="sys-spark-key">
                <i style={{ background: s.color }} />
                {s.name}
              </span>
            ) : null,
          )}
        </div>
      )}
      <div className="sys-spark" style={{ height }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={ariaLabel}>
          <defs>
            {drawn.map((d, i) => (
              <linearGradient key={i} id={`${uid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={d.series.color} stopOpacity={0.3} />
                <stop offset="100%" stopColor={d.series.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          {drawn.map((d, i) => (
            <g key={i}>
              <path d={d.geo.area} fill={`url(#${uid}-${i})`} />
              <path
                d={d.geo.line}
                fill="none"
                stroke={d.series.color}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>
        {drawn.map((d, i) => (
          <span
            key={i}
            className="sys-spark-dot"
            style={{
              left: `${d.geo.last.x}%`,
              top: `${(d.geo.last.y / H) * 100}%`,
              background: d.series.color,
              boxShadow: `0 0 0 2px ${token.colorBgContainer}`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

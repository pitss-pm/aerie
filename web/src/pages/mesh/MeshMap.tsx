// The interactive wire map: camera boxes, node boxes, storage and the wires
// between them. Nodes can be focused by click or keyboard to highlight their
// wires; every item shows a tooltip on hover or focus.
import { useCallback, useEffect, useMemo, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "antd";
import { flowDuration } from "./format";
import { buildMap, isFaded } from "./mapModel";
import type { LostNode, Overview } from "./types";
import { useElementWidth } from "./useElementWidth";

const aria = (s: string) => s.replaceAll("\n", ", ");

type Tip = { text: string; x: number; y: number };

export type MeshMapProps = {
  overview: Overview;
  lost: LostNode[];
  now?: number;
};

export default function MeshMap({ overview, lost, now }: MeshMapProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [canvasRef, canvasWidth] = useElementWidth<HTMLDivElement>(960);

  const liveIds = useMemo(() => new Set(overview.nodes.map((n) => n.id)), [overview.nodes]);
  const activeChosen = chosen && liveIds.has(chosen) ? chosen : null;

  useEffect(() => {
    if (chosen && !liveIds.has(chosen)) setChosen(null);
  }, [chosen, liveIds]);

  const at = now ?? Date.now();
  const model = buildMap(overview, lost, canvasWidth, at);

  const pick = useCallback((id: string) => {
    setChosen((prev) => (prev === id ? null : id));
  }, []);

  const showAt = useCallback((text: string, clientX?: number, clientY?: number, el?: Element | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const box = canvas.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    const px = clientX !== undefined ? clientX : r ? r.left + r.width / 2 : 0;
    const py = clientY !== undefined ? clientY : r ? r.top + r.height / 2 : 0;
    setTip({ text, x: px - box.left, y: py - box.top });
  }, [canvasRef]);

  const handlers = (label: string) => ({
    onPointerMove: (e: PointerEvent<SVGGElement>) => showAt(label, e.clientX, e.clientY),
    onPointerLeave: () => setTip(null),
    onFocus: (e: FocusEvent<SVGGElement>) => showAt(label, undefined, undefined, e.currentTarget),
    onBlur: () => setTip(null),
  });

  const onKeyDown = (e: KeyboardEvent<SVGGElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(id);
    }
  };

  const faded = (ids: string[]) => isFaded(ids, activeChosen, liveIds);

  const tipLeft = tip ? Math.max(4, Math.min(tip.x + 14, Math.max(4, model.width - 250))) : 0;
  const tipTop = tip ? Math.max(4, Math.min(tip.y + 14, Math.max(4, model.height - 96))) : 0;

  return (
    <div className="mesh-map">
      {activeChosen && (
        <div className="mesh-map-bar">
          <span className="mesh-chip">
            Focused on <b>{activeChosen}</b>
          </span>
          <Button size="small" type="text" onClick={() => setChosen(null)}>
            Show all
          </Button>
        </div>
      )}
      <div className="mesh-map-canvas" ref={canvasRef}>
        <svg
          className={`mesh-svg${model.tight ? " tight" : ""}`}
          role="group"
          aria-label="Cameras, the devices that record them, and the storage"
          viewBox={`0 0 ${model.width} ${model.height}`}
          style={{ height: model.height }}
        >
          {model.wires.map((w) => (
            <g
              key={w.id}
              className={`mesh-item mesh-wire-item${faded(w.ids) ? " mesh-fade" : ""}`}
              tabIndex={0}
              role="img"
              aria-label={aria(w.label)}
              {...handlers(w.label)}
            >
              <path d={w.d} className={`mesh-wire ${w.kind}`} strokeWidth={w.strokeWidth} />
              {w.flow !== null && (
                <path
                  d={w.d}
                  className="mesh-flow"
                  style={{ animationDuration: `${flowDuration(w.flow).toFixed(2)}s` }}
                />
              )}
              <path d={w.d} className="mesh-hit" />
            </g>
          ))}

          {model.cameras.map((c) => (
            <g
              key={c.id}
              className={`mesh-item mesh-camera${faded(c.ids) ? " mesh-fade" : ""}`}
              tabIndex={0}
              role="img"
              aria-label={aria(c.label)}
              {...handlers(c.label)}
            >
              <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={8} className="mesh-box" />
              <text x={c.titleX} y={c.titleY} className="mesh-title">
                {c.title}
              </text>
              <text x={c.subX} y={c.subY} className="mesh-small">
                {c.sub}
              </text>
              {c.motion && <circle cx={c.motionCx} cy={c.motionCy} r={4} className="mesh-motion-dot" />}
            </g>
          ))}

          {model.nodes.map((n) =>
            n.lost ? (
              <g
                key={n.id}
                className={`mesh-item mesh-node mesh-lost${faded(n.ids) ? " mesh-fade" : ""}`}
                tabIndex={0}
                role="img"
                aria-label={aria(n.label)}
                {...handlers(n.label)}
              >
                <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={10} className="mesh-box" />
                <text x={n.titleX} y={n.titleY} className="mesh-title">
                  {n.title}
                </text>
                <text x={n.stateX} y={n.stateY} className="mesh-small">
                  {n.state}
                </text>
              </g>
            ) : (
              <g
                key={n.id}
                className={`mesh-item mesh-node mesh-clickable${n.self ? " mesh-self" : ""}${faded(n.ids) ? " mesh-fade" : ""}${activeChosen === n.id ? " mesh-chosen" : ""}`}
                tabIndex={0}
                role="button"
                aria-pressed={activeChosen === n.id}
                aria-label={aria(n.label)}
                onClick={() => pick(n.id)}
                onKeyDown={(e) => onKeyDown(e, n.id)}
                {...handlers(n.label)}
              >
                <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={10} className="mesh-box" />
                <text x={n.titleX} y={n.titleY} className="mesh-title">
                  {n.title}
                </text>
                <text x={n.stateX} y={n.stateY} className="mesh-small">
                  {n.state}
                </text>
                <text x={n.moreX} y={n.moreY} className="mesh-small">
                  {n.more}
                </text>
                {n.cpu !== null && (
                  <>
                    <rect x={n.meterX} y={n.cpuY} width={n.meterW} height={5} rx={2.5} className="mesh-track" />
                    <rect
                      x={n.meterX}
                      y={n.cpuY}
                      width={Math.max((n.meterW * Math.min(100, Math.max(0, n.cpu))) / 100, 3)}
                      height={5}
                      rx={2.5}
                      className={`mesh-cpu-bar${n.cpu > 85 ? " over" : ""}`}
                    />
                  </>
                )}
                <rect x={n.meterX} y={n.memY} width={n.meterW} height={5} rx={2.5} className="mesh-track" />
                <rect
                  x={n.meterX}
                  y={n.memY}
                  width={Math.max(n.meterW * n.memFrac, 3)}
                  height={5}
                  rx={2.5}
                  className={`mesh-mem-bar${n.pressure ? " full" : ""}`}
                />
                {n.pressure && <circle cx={n.pulseCx} cy={n.pulseCy} r={5} className="mesh-pulse" />}
              </g>
            ),
          )}

          <g
            className={`mesh-item mesh-storage${faded(model.storage.ids) ? " mesh-fade" : ""}`}
            tabIndex={0}
            role="img"
            aria-label={aria(model.storage.label)}
            {...handlers(model.storage.label)}
          >
            <rect x={model.storage.x} y={model.storage.y} width={model.storage.w} height={model.storage.h} rx={10} className="mesh-box" />
            <text x={model.storage.titleX} y={model.storage.titleY} className="mesh-title">
              {model.storage.title}
            </text>
            <text x={model.storage.line1X} y={model.storage.line1Y} className="mesh-small">
              {model.storage.line1}
            </text>
            <text x={model.storage.line2X} y={model.storage.line2Y} className="mesh-small">
              {model.storage.line2}
            </text>
            {model.storage.hasTotal && (
              <>
                <rect x={model.storage.meterX} y={model.storage.meterY} width={model.storage.meterW} height={5} rx={2.5} className="mesh-track" />
                <rect
                  x={model.storage.meterX}
                  y={model.storage.meterY}
                  width={Math.max(model.storage.meterW * model.storage.share, 3)}
                  height={5}
                  rx={2.5}
                  className={`mesh-storage-bar${model.storage.share > 0.9 ? " over" : ""}`}
                />
              </>
            )}
          </g>

          {model.peerLabels.map((p) => (
            <g key={p.id} className={`mesh-peer-label${faded(p.ids) ? " mesh-fade" : ""}`} aria-hidden="true">
              <text x={p.x} y={p.y} className="mesh-small">
                {p.text}
              </text>
            </g>
          ))}
        </svg>
        {tip && (
          <div className="mesh-tip" role="tooltip" style={{ left: tipLeft, top: tipTop }}>
            {tip.text}
          </div>
        )}
      </div>
      <div className="mesh-legend">
        <span>
          <i style={{ background: "var(--m-in)" }} />
          Camera video
        </span>
        <span>
          <i style={{ background: "var(--m-out)" }} />
          Uploads
        </span>
        <span>
          <i style={{ background: "var(--m-accent)" }} />
          CPU bar
        </span>
        <span>
          <i style={{ background: "var(--m-link)" }} />
          Memory bar
        </span>
        {model.peers && (
          <span>
            <i style={{ background: "var(--m-link)" }} />
            Mesh link, with latency
          </span>
        )}
        <span>
          <i style={{ background: "var(--m-line)" }} />
          Not connected
        </span>
      </div>
    </div>
  );
}

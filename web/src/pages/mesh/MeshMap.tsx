// The interactive wire map: camera boxes, node boxes, storage and the wires
// between them. Nodes can be focused by click or keyboard to highlight their
// wires; every item shows a tooltip on hover or focus.
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Button } from "antd";
import { flowDuration } from "./format";
import { buildMap, isFaded, type MapModel } from "./mapModel";
import type { LostNode, Overview } from "./types";
import { useElementWidth } from "./useElementWidth";

const aria = (s: string) => s.replaceAll("\n", ", ");

type TipKind = "wire" | "camera" | "node" | "storage";
type TipTarget = { kind: TipKind; id: string };
type Tip = TipTarget & { x: number; y: number };

function tipLabel(model: MapModel, target: TipTarget): string | undefined {
  if (target.kind === "wire") return model.wires.find((w) => w.id === target.id)?.label;
  if (target.kind === "camera") return model.cameras.find((c) => c.id === target.id)?.label;
  if (target.kind === "node") return model.nodes.find((n) => n.id === target.id)?.label;
  return model.storage.label;
}

export type MeshMapProps = {
  overview: Overview;
  lost: LostNode[];
  now?: number;
};

export default function MeshMap({ overview, lost, now }: MeshMapProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [tipPos, setTipPos] = useState({ left: 0, top: 0 });
  const tipRef = useRef<HTMLDivElement>(null);
  const [canvasRef, canvasWidth] = useElementWidth<HTMLDivElement>(960);

  const liveIds = useMemo(() => new Set(overview.nodes.map((n) => n.id)), [overview.nodes]);
  // A chosen node keeps its focus while it is gone (for the lost-node TTL), so
  // the fade and highlight return as soon as it comes back.
  const activeChosen = chosen && liveIds.has(chosen) ? chosen : null;

  const at = now ?? Date.now();
  const model = buildMap(overview, lost, canvasWidth, at);
  const tipText = tip ? tipLabel(model, tip) : undefined;

  const pick = useCallback((id: string) => {
    setChosen((prev) => (prev === id ? null : id));
  }, []);

  const showAt = useCallback((target: TipTarget, clientX?: number, clientY?: number, el?: Element | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const box = canvas.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    const px = clientX !== undefined ? clientX : r ? r.left + r.width / 2 : 0;
    const py = clientY !== undefined ? clientY : r ? r.top + r.height / 2 : 0;
    setTip({ ...target, x: px - box.left, y: py - box.top });
  }, [canvasRef]);

  const handlers = (target: TipTarget) => ({
    onPointerMove: (e: PointerEvent<SVGGElement>) => showAt(target, e.clientX, e.clientY),
    onPointerLeave: () => setTip(null),
    onFocus: (e: FocusEvent<SVGGElement>) => showAt(target, undefined, undefined, e.currentTarget),
    onBlur: () => setTip(null),
  });

  const onKeyDown = (e: KeyboardEvent<SVGGElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(id);
    }
  };

  const faded = (ids: string[]) => isFaded(ids, activeChosen, liveIds);

  // Clamp the tooltip inside the map using its measured size and the canvas
  // box, the way the static page does, rather than a guessed size.
  useLayoutEffect(() => {
    if (!tip || tipText === undefined || !tipRef.current) return;
    const el = tipRef.current;
    const tw = el.offsetWidth || 250;
    const th = el.offsetHeight || 96;
    const box = canvasRef.current?.getBoundingClientRect();
    const cw = box && box.width ? box.width : model.width;
    const ch = box && box.height ? box.height : model.height;
    const left = Math.max(4, Math.min(tip.x + 14, Math.max(4, cw - tw - 6)));
    const top = Math.max(4, Math.min(tip.y + 14, Math.max(4, ch - th - 6)));
    setTipPos({ left, top });
  }, [tip, tipText, model.width, model.height, canvasRef]);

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
              {...handlers({ kind: "wire", id: w.id })}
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
              {...handlers({ kind: "camera", id: c.id })}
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
                {...handlers({ kind: "node", id: n.id })}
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
                {...handlers({ kind: "node", id: n.id })}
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
            {...handlers({ kind: "storage", id: "storage" })}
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
        {tip && tipText !== undefined && (
          <div ref={tipRef} className="mesh-tip" role="tooltip" style={{ left: tipPos.left, top: tipPos.top }}>
            {tipText}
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
          <i style={{ background: "var(--m-accent-bar)" }} />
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

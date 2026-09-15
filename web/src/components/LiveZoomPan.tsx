import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Button } from "antd";
import { CompressOutlined } from "@ant-design/icons";

type Props = {
  children: ReactNode;
  enabled?: boolean;
  resetKey?: string;
};

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const STEP = 0.25;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// LiveZoomPan lets the expanded player zoom between 1x and 4x with the wheel
// and drag the picture while zoomed. It resets on camera change and on the
// reset button.
export default function LiveZoomPan({ children, enabled = true, resetKey }: Props) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const scaleRef = useRef(1);
  const offsetRef = useRef({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const apply = (nextScale: number, nextOffset: { x: number; y: number }) => {
    scaleRef.current = nextScale;
    offsetRef.current = nextOffset;
    setScale(nextScale);
    setOffset(nextOffset);
  };

  const reset = () => {
    drag.current = null;
    setDragging(false);
    apply(1, { x: 0, y: 0 });
  };

  useEffect(() => {
    reset();
  }, [resetKey]);

  useEffect(() => {
    if (!enabled) reset();
  }, [enabled]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const direction = e.deltaY < 0 ? 1 : -1;
      const next = clamp(Math.round((scaleRef.current + direction * STEP) * 100) / 100, MIN_SCALE, MAX_SCALE);
      apply(next, next === 1 ? { x: 0, y: 0 } : offsetRef.current);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [enabled]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!enabled || scaleRef.current <= 1) return;
    if ((e.target as HTMLElement | null)?.closest(".live-zoom-controls")) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    drag.current = { x: e.clientX, y: e.clientY, ox: offsetRef.current.x, oy: offsetRef.current.y };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer capture is optional */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    const w = rect && rect.width > 0 ? rect.width : 1000;
    const h = rect && rect.height > 0 ? rect.height : 1000;
    const limitX = ((scaleRef.current - 1) * w) / 2;
    const limitY = ((scaleRef.current - 1) * h) / 2;
    apply(scaleRef.current, {
      x: clamp(d.ox + (e.clientX - d.x), -limitX, limitX),
      y: clamp(d.oy + (e.clientY - d.y), -limitY, limitY),
    });
  };

  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };

  return (
    <div
      ref={viewportRef}
      className={`live-zoom-viewport${dragging ? " dragging" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
    >
      <div
        className="live-zoom-stage"
        data-zoom={scale}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
      >
        {children}
      </div>
      {enabled && (
        <div className="live-zoom-controls" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <span className="live-zoom-level" aria-live="polite">
            {scale.toFixed(1)}×
          </span>
          <Button
            size="small"
            type="text"
            icon={<CompressOutlined />}
            aria-label="Reset zoom"
            disabled={scale === 1}
            onClick={reset}
          />
        </div>
      )}
    </div>
  );
}

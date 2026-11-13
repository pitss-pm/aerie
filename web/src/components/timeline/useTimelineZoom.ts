// useTimelineZoom owns the zoom level and the visible window of the shared
// timeline. Zooming keeps an anchor time (the playhead when it is visible) in
// place and panning slides the same-width window along the day. A rolling
// window whose bounds slide without changing resetKey keeps the user's zoom
// and clamps the window into the new bounds.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_ZOOM_INDEX,
  clampViewCenter,
  clampZoomIndex,
  panCenter,
  timelineView,
  zoomAnchor,
  zoomSpan,
  type ViewWindow,
} from "../../lib/timeline";

export type TimelineZoom = {
  zoomIndex: number;
  view: ViewWindow;
  canZoomIn: boolean;
  canZoomOut: boolean;
  zoomIn: (anchor?: number) => void;
  zoomOut: (anchor?: number) => void;
  zoomToLevel: (level: number, anchor?: number) => void;
  resetZoom: () => void;
  panBy: (deltaSeconds: number) => void;
  panToCenter: (center: number) => void;
  anchorForZoom: (cursor: number | null) => number;
};

export function useTimelineZoom(dayFrom: number, dayBefore: number, resetKey?: string): TimelineZoom {
  const [zoomIndex, setZoomIndex] = useState(0);
  const [center, setCenter] = useState(() => (dayFrom + dayBefore) / 2);
  const key = resetKey ?? `${dayFrom}|${dayBefore}`;
  const keyRef = useRef(key);
  const boundsRef = useRef(`${dayFrom}|${dayBefore}`);

  // A different range starts back at the whole day; sliding bounds keep the
  // chosen zoom level and only clamp the window into the new day.
  useEffect(() => {
    const bounds = `${dayFrom}|${dayBefore}`;
    if (keyRef.current !== key) {
      keyRef.current = key;
      boundsRef.current = bounds;
      setZoomIndex(0);
      setCenter((dayFrom + dayBefore) / 2);
      return;
    }
    if (boundsRef.current === bounds) return;
    boundsRef.current = bounds;
    setCenter((current) =>
      clampViewCenter(current, dayFrom, dayBefore, zoomSpan(dayFrom, dayBefore, zoomIndex)),
    );
  }, [key, dayFrom, dayBefore, zoomIndex]);

  const view = useMemo(
    () => timelineView(dayFrom, dayBefore, zoomIndex, center),
    [dayFrom, dayBefore, zoomIndex, center],
  );

  const zoomToLevel = useCallback(
    (level: number, anchor?: number) => {
      const next = clampZoomIndex(level);
      const span = zoomSpan(dayFrom, dayBefore, next);
      const target =
        anchor !== undefined && Number.isFinite(anchor)
          ? anchor
          : timelineView(dayFrom, dayBefore, zoomIndex, center).center;
      setZoomIndex(next);
      setCenter(clampViewCenter(target, dayFrom, dayBefore, span));
    },
    [dayFrom, dayBefore, zoomIndex, center],
  );

  const anchorForZoom = useCallback((cursor: number | null) => zoomAnchor(view, cursor), [view]);

  const zoomIn = useCallback(
    (anchor?: number) => zoomToLevel(zoomIndex + 1, anchor),
    [zoomIndex, zoomToLevel],
  );

  const zoomOut = useCallback(
    (anchor?: number) => zoomToLevel(zoomIndex - 1, anchor),
    [zoomIndex, zoomToLevel],
  );

  const resetZoom = useCallback(() => {
    setZoomIndex(0);
    setCenter((dayFrom + dayBefore) / 2);
  }, [dayFrom, dayBefore]);

  const panBy = useCallback(
    (deltaSeconds: number) => {
      setCenter((current) => {
        const currentView = timelineView(dayFrom, dayBefore, zoomIndex, current);
        return panCenter(dayFrom, dayBefore, zoomIndex, currentView.center, deltaSeconds);
      });
    },
    [dayFrom, dayBefore, zoomIndex],
  );

  const panToCenter = useCallback(
    (nextCenter: number) => {
      const span = zoomSpan(dayFrom, dayBefore, zoomIndex);
      setCenter(clampViewCenter(nextCenter, dayFrom, dayBefore, span));
    },
    [dayFrom, dayBefore, zoomIndex],
  );

  return {
    zoomIndex,
    view,
    canZoomIn: zoomIndex < MAX_ZOOM_INDEX,
    canZoomOut: zoomIndex > 0,
    zoomIn,
    zoomOut,
    zoomToLevel,
    resetZoom,
    panBy,
    panToCenter,
    anchorForZoom,
  };
}

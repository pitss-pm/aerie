// Shared helpers for the read-only Settings views that read the node's
// configuration and other existing APIs without pretending to save changes.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Alert, Button, Card, Skeleton, Switch } from "antd";
import { ApiError, request } from "./api";

export type ConfigZone = {
  objects?: string[];
  color?: number[];
  coordinates?: unknown;
  distances?: unknown;
  inertia?: number;
  loitering_time?: number;
};

export type ConfigCamera = {
  name?: string;
  enabled?: boolean;
  enabled_in_config?: boolean;
  detect?: {
    enabled?: boolean;
    width?: number;
    height?: number;
    fps?: number;
    min_area?: number;
    threshold?: number;
    [key: string]: unknown;
  };
  motion?: {
    enabled?: boolean;
    enabled_in_config?: boolean;
    threshold?: number;
    contour_area?: number;
    improve_contrast?: boolean;
    frame_height?: number;
    lightning_threshold?: number;
    delta_alpha?: number;
    frame_alpha?: number;
    mask?: unknown;
    raw_mask?: unknown;
    [key: string]: unknown;
  };
  record?: {
    enabled?: boolean;
    enabled_in_config?: boolean;
    retain?: { days?: number; mode?: string };
    alerts?: unknown;
    detections?: unknown;
    [key: string]: unknown;
  };
  snapshots?: {
    enabled?: boolean;
    clean_copy?: boolean;
    bounding_box?: boolean;
    timestamp?: boolean;
    crop?: boolean;
    quality?: number;
    retain?: unknown;
    [key: string]: unknown;
  };
  review?: {
    alerts?: { enabled?: boolean; enabled_in_config?: boolean; labels?: string[]; required_zones?: string[] };
    detections?: { enabled?: boolean; enabled_in_config?: boolean; required_zones?: string[] };
    [key: string]: unknown;
  };
  audio?: { enabled?: boolean; enabled_in_config?: boolean; listen?: string[]; min_volume?: number; [key: string]: unknown };
  objects?: {
    track?: string[];
    mask?: unknown;
    filters?: Record<string, unknown>;
    [key: string]: unknown;
  };
  zones?: Record<string, ConfigZone>;
  ffmpeg?: {
    inputs?: { path?: string; roles?: string[]; [key: string]: unknown }[];
    [key: string]: unknown;
  };
  live?: { streams?: Record<string, unknown>; [key: string]: unknown };
  [key: string]: unknown;
};

export type ConfigDoc = {
  cameras?: Record<string, ConfigCamera>;
  detectors?: Record<string, unknown>;
  model?: { model_type?: string; width?: number; height?: number; [key: string]: unknown };
  semantic_search?: { enabled?: boolean; model?: string; model_size?: string; reindex?: boolean };
  face_recognition?: { enabled?: boolean; model_size?: string; [key: string]: unknown };
  lpr?: { enabled?: boolean; model_size?: string; [key: string]: unknown };
  classification?: { bird?: { enabled?: boolean; threshold?: number } };
  genai?: { enabled?: boolean; provider?: string; model?: string };
  plus?: { enabled?: boolean };
  notifications?: { enabled?: boolean; enabled_in_config?: boolean; cooldown?: number };
  [key: string]: unknown;
};

// useConfigDoc reads GET /api/config only while enabled, keeping the loaded
// configuration across the read-only Settings views. A failed reload keeps
// the last values on screen but surfaces the error (status included: 404
// means the node has no nvr.config, which is not retryable).
export function useConfigDoc(enabled: boolean) {
  const [config, setConfig] = useState<ConfigDoc>();
  const [error, setError] = useState<string>();
  const [errorStatus, setErrorStatus] = useState<number>();
  const [loading, setLoading] = useState(enabled);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await request<ConfigDoc>("/api/config");
      if (alive.current) {
        setConfig(next);
        setError(undefined);
        setErrorStatus(undefined);
      }
    } catch (e) {
      if (alive.current) {
        setError(e instanceof Error ? e.message : String(e));
        setErrorStatus(e instanceof ApiError ? e.status : undefined);
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  return { config, error, errorStatus, loading, reload };
}

export function ReadOnlyNotice({ description, style }: { description: ReactNode; style?: CSSProperties }) {
  return (
    <Alert
      type="info"
      showIcon
      title="Aerie backend does not support editing this yet"
      description={description}
      style={{ marginBottom: 16, ...style }}
    />
  );
}

export function ConfigError({
  error,
  status,
  onReload,
  stale,
}: {
  error: string;
  status?: number;
  onReload: () => void;
  stale?: boolean;
}) {
  if (status === 404) {
    return (
      <Alert
        type="info"
        showIcon
        title="Configuration is not available on this node"
        description="This node has no nvr.config, so there is no camera configuration to read. The other Settings tabs still work."
        style={{ marginBottom: 16 }}
      />
    );
  }
  return (
    <Alert
      type="error"
      showIcon
      title="The configuration cannot be read"
      description={stale ? `${error}${/[.!?]$/.test(error) ? "" : "."} Showing the last loaded values.` : error}
      action={
        <Button size="small" onClick={onReload}>
          Try again
        </Button>
      }
      style={{ marginBottom: 16 }}
    />
  );
}

export function ConfigLoading() {
  return (
    <Card className="settings-section-card">
      <Skeleton active paragraph={{ rows: 5 }} />
    </Card>
  );
}

export function ReadOnlySwitchRow({
  id,
  label,
  help,
  checked,
}: {
  id: string;
  label: string;
  help?: ReactNode;
  checked?: boolean;
}) {
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <div className="setting-title">
          <label htmlFor={id} className="setting-label">
            {label}
          </label>
        </div>
        {help && <span className="setting-help">{help}</span>}
      </div>
      <div className="setting-control">
        <Switch id={id} aria-label={label} checked={!!checked} disabled />
      </div>
    </div>
  );
}

export function valueText(value: unknown): string {
  if (value === null || value === undefined) return "–";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((v) => valueText(v)).join(", ") : "None";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function SubTitle({ children }: { children: ReactNode }) {
  return (
    <div className="settings-subsection">
      <h4 className="settings-subsection-heading">{children}</h4>
    </div>
  );
}

export function polygonCount(mask: unknown): number {
  if (!mask) return 0;
  if (Array.isArray(mask)) {
    if (mask.length === 0) return 0;
    // A single polygon is a list of points; a list of polygons is nested.
    if (mask.every((item) => Array.isArray(item) && item.length === 2 && item.every((n) => typeof n === "number"))) return 1;
    return mask.length;
  }
  return 1;
}

export function maskList(mask: unknown): unknown[] {
  if (!mask) return [];
  return Array.isArray(mask) ? mask : [mask];
}

export function pointCount(polygon: unknown): number {
  if (typeof polygon === "string") {
    const numbers = polygon.split(",").filter((part) => part.trim() !== "").length;
    return Math.ceil(numbers / 2);
  }
  if (Array.isArray(polygon)) {
    if (polygon.length && polygon.every((item) => Array.isArray(item))) return polygon.length;
    return polygon.length;
  }
  return 0;
}

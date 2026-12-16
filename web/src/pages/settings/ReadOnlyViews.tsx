// Read-only and API-limited Settings views. Each one shows what Aerie's
// existing API really returns and says plainly when the backend has no write
// support yet; nothing here pretends to save.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Card, Descriptions, Skeleton, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { api, redirectToLogin } from "../../api";
import {
  ConfigError,
  ConfigLoading,
  maskList,
  pointCount,
  ReadOnlyNotice,
  ReadOnlySwitchRow,
  valueText,
  type ConfigDoc,
} from "./readOnly";

export type ReadOnlyViewProps = {
  config?: ConfigDoc;
  configError?: string;
  configErrorStatus?: number;
  configLoading: boolean;
  reloadConfig: () => void;
  camera?: string;
};

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function CameraMissing() {
  return (
    <Card className="settings-section-card">
      <Typography.Text type="secondary">Select a camera to see its settings.</Typography.Text>
    </Card>
  );
}

export function EnrichmentsView({ config, configError, configErrorStatus, configLoading, reloadConfig }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const search = config.semantic_search ?? {};
  const bird = config.classification?.bird ?? {};
  const face = config.face_recognition ?? {};
  const lpr = config.lpr ?? {};
  const genai = config.genai ?? {};
  return (
    <Card className="settings-section-card" title="Enrichments Settings">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="Aerie does not run semantic search, bird classification, license-plate recognition or generated descriptions yet. Face detection, the face library and people counting use Aerie's built-in Go pipeline (see docs/FACES.md). These values are read from GET /api/config; changing them from the UI is not supported by the backend." />

      <h4 className="settings-subsection-heading">Semantic Search</h4>
      <p className="settings-section-intro">
        Semantic Search lets you find tracked objects by image, a text description or an automatically generated description.
      </p>
      <ReadOnlySwitchRow id="enrich-semantic" label="Semantic Search" checked={search.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "model", label: "Model", children: valueText(search.model) },
          { key: "size", label: "Model size", children: valueText(search.model_size) },
        ]}
      />

      <h4 className="settings-subsection-heading">Bird Classification</h4>
      <p className="settings-section-intro">
        Bird classification identifies known birds and adds their common name as a sub label.
      </p>
      <ReadOnlySwitchRow id="enrich-bird" label="Bird Classification" checked={bird.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[{ key: "threshold", label: "Threshold", children: valueText(bird.threshold) }]}
      />

      <h4 className="settings-subsection-heading">Face Recognition</h4>
      <p className="settings-section-intro">
        Face recognition assigns a person's name as a sub label when their face is recognized.
      </p>
      <ReadOnlySwitchRow id="enrich-face" label="Face Recognition" checked={face.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[{ key: "size", label: "Model size", children: valueText(face.model_size) }]}
      />

      <h4 className="settings-subsection-heading">License Plate Recognition</h4>
      <p className="settings-section-intro">
        License plate recognition reads plates on vehicles and adds the recognized characters as a sub label.
      </p>
      <ReadOnlySwitchRow id="enrich-lpr" label="License Plate Recognition" checked={lpr.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[{ key: "size", label: "Model size", children: valueText(lpr.model_size) }]}
      />

      <h4 className="settings-subsection-heading">Generated Descriptions</h4>
      <p className="settings-section-intro">
        Describes tracked objects in words. Aerie does not send frames to a description service.
      </p>
      <ReadOnlySwitchRow id="enrich-genai" label="Generated Descriptions" checked={genai.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "provider", label: "Provider", children: valueText(genai.provider) },
          { key: "model", label: "Model", children: valueText(genai.model) },
        ]}
      />
    </Card>
  );
}

export function CameraSettingsView({ config, configError, configErrorStatus, configLoading, reloadConfig, camera }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const cam = camera ? config.cameras?.[camera] : undefined;
  if (!cam) {
    return (
      <>
        {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
        <CameraMissing />
      </>
    );
  }
  const inputs = cam.ffmpeg?.inputs ?? [];
  const inputRows = inputs.map((input, index) => ({
    key: String(index),
    path: input.path ?? "–",
    roles: input.roles?.length ? input.roles.join(", ") : "–",
  }));
  return (
    <Card className="settings-section-card" title="Camera settings">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="These values come from GET /api/config for the selected camera. Changing camera settings from the UI is not supported by the backend yet; edit the configuration file and restart Aerie." />

      <h4 className="settings-subsection-heading">Streams</h4>
      <ReadOnlySwitchRow
        id="cam-enabled"
        label="Enabled"
        help="Temporarily disable a camera until Aerie restarts. Detection, recording and debugging stop for it."
        checked={cam.enabled}
      />
      <Table
        size="small"
        pagination={false}
        rowKey="key"
        dataSource={inputRows}
        columns={[
          { title: "Input", dataIndex: "path", key: "path" },
          { title: "Roles", dataIndex: "roles", key: "roles" },
        ]}
      />

      <h4 className="settings-subsection-heading">Review classification</h4>
      <ReadOnlySwitchRow id="cam-detect" label="Object detection" checked={cam.detect?.enabled} />
      <ReadOnlySwitchRow id="cam-motion" label="Motion detection" checked={cam.motion?.enabled} />
      <ReadOnlySwitchRow id="cam-alerts" label="Alerts" checked={cam.review?.alerts?.enabled} />
      <ReadOnlySwitchRow id="cam-detections" label="Detections" checked={cam.review?.detections?.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          {
            key: "resolution",
            label: "Detection resolution",
            children:
              cam.detect?.width && cam.detect?.height ? `${cam.detect.width} × ${cam.detect.height}` : "–",
          },
          { key: "fps", label: "Detection FPS", children: valueText(cam.detect?.fps) },
          { key: "tracked", label: "Tracked labels", children: valueText(cam.objects?.track) },
          { key: "alert-labels", label: "Alert labels", children: valueText(cam.review?.alerts?.labels) },
          { key: "alert-zones", label: "Alerts required zones", children: valueText(cam.review?.alerts?.required_zones) },
          { key: "detect-zones", label: "Detections required zones", children: valueText(cam.review?.detections?.required_zones) },
        ]}
      />

      <h4 className="settings-subsection-heading">Recordings</h4>
      <ReadOnlySwitchRow id="cam-record" label="Recordings" checked={cam.record?.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "retain-days", label: "Retain days", children: valueText(cam.record?.retain?.days) },
          { key: "retain-mode", label: "Retain mode", children: valueText(cam.record?.retain?.mode) },
        ]}
      />

      <h4 className="settings-subsection-heading">Snapshots</h4>
      <ReadOnlySwitchRow id="cam-snapshots" label="Snapshots" checked={cam.snapshots?.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "clean-copy", label: "Clean copy snapshots", children: valueText(cam.snapshots?.clean_copy) },
          { key: "bounding-box", label: "Bounding box", children: valueText(cam.snapshots?.bounding_box) },
          { key: "timestamp", label: "Timestamp", children: valueText(cam.snapshots?.timestamp) },
          { key: "quality", label: "Quality", children: valueText(cam.snapshots?.quality) },
        ]}
      />

      <h4 className="settings-subsection-heading">Audio</h4>
      <ReadOnlySwitchRow id="cam-audio" label="Audio detection" checked={cam.audio?.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[{ key: "listen", label: "Listen for", children: valueText(cam.audio?.listen) }]}
      />
    </Card>
  );
}

function zoneColor(color?: number[]): string | undefined {
  if (!color || color.length < 3) return undefined;
  return `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
}

export function MasksZonesView({ config, configError, configErrorStatus, configLoading, reloadConfig, camera }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const cam = camera ? config.cameras?.[camera] : undefined;
  if (!cam) {
    return (
      <>
        {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
        <CameraMissing />
      </>
    );
  }
  const zones = Object.entries(cam.zones ?? {}).map(([name, zone]) => ({
    name,
    objects: zone?.objects?.length ? zone.objects.join(", ") : "Any",
    points: pointCount(zone?.coordinates),
    color: zoneColor(zone?.color),
  }));
  const motionMasks = maskList(cam.motion?.mask).filter(Boolean);
  const objectMasks = maskList(cam.objects?.mask).filter(Boolean);
  const zoneColumns: ColumnsType<(typeof zones)[number]> = [
    {
      title: "Zone",
      dataIndex: "name",
      key: "name",
      render: (name: string, zone) => (
        <span className="settings-zone-name">
          {zone.color && <span className="settings-zone-swatch" style={{ background: zone.color }} aria-hidden="true" />}
          {name}
        </span>
      ),
    },
    { title: "Objects", dataIndex: "objects", key: "objects" },
    { title: "Points", dataIndex: "points", key: "points" },
  ];
  return (
    <Card className="settings-section-card" title="Masks & zones">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="Zones and masks are read from GET /api/config. The polygon editor and saving mask changes are not supported by the backend yet; edit the configuration file and restart Aerie." />

      <h4 className="settings-subsection-heading">Zones</h4>
      {zones.length ? (
        <Table size="small" pagination={false} rowKey="name" columns={zoneColumns} dataSource={zones} />
      ) : (
        <Typography.Text type="secondary">No zones are defined for this camera.</Typography.Text>
      )}

      <h4 className="settings-subsection-heading">Motion masks</h4>
      {motionMasks.length ? (
        <ul className="settings-mask-list">
          {motionMasks.map((mask, index) => (
            <li key={index}>
              Motion Mask {index + 1} · {pointCount(mask)} points
            </li>
          ))}
        </ul>
      ) : (
        <Typography.Text type="secondary">No motion masks are defined for this camera.</Typography.Text>
      )}

      <h4 className="settings-subsection-heading">Object masks</h4>
      {objectMasks.length ? (
        <ul className="settings-mask-list">
          {objectMasks.map((mask, index) => (
            <li key={index}>
              Object Mask {index + 1} · {pointCount(mask)} points
            </li>
          ))}
        </ul>
      ) : (
        <Typography.Text type="secondary">No object masks are defined for this camera.</Typography.Text>
      )}
    </Card>
  );
}

export function MotionTunerView({ config, configError, configErrorStatus, configLoading, reloadConfig, camera }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const cam = camera ? config.cameras?.[camera] : undefined;
  if (!cam) {
    return (
      <>
        {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
        <CameraMissing />
      </>
    );
  }
  const motion = cam.motion ?? {};
  return (
    <Card className="settings-section-card" title="Motion tuner">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="Aerie reads motion settings from GET /api/config. The backend does not accept motion tuner changes from the UI yet; edit the configuration file and restart Aerie." />

      <p className="settings-section-intro">
        Motion detection is the first check for anything happening in the frame. These values are configured per camera in the
        configuration file.
      </p>
      <ReadOnlySwitchRow id="motion-enabled" label="Motion detection" checked={motion.enabled} />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "threshold", label: "Threshold", children: valueText(motion.threshold) },
          { key: "contour", label: "Contour area", children: valueText(motion.contour_area) },
          { key: "contrast", label: "Improve contrast", children: valueText(motion.improve_contrast) },
          { key: "frame-height", label: "Frame height", children: valueText(motion.frame_height) },
          { key: "lightning", label: "Lightning threshold", children: valueText(motion.lightning_threshold) },
          { key: "delta", label: "Delta alpha", children: valueText(motion.delta_alpha) },
          { key: "frame-alpha", label: "Frame alpha", children: valueText(motion.frame_alpha) },
        ]}
      />
      <SectionNote>
        Threshold decides how much a pixel's brightness must change to count as motion (default 30). Contour area decides which
        groups of changed pixels qualify (default 10). Improve contrast helps in darker scenes.
      </SectionNote>
    </Card>
  );
}

function SectionNote({ children }: { children: ReactNode }) {
  return <p className="settings-readonly-note">{children}</p>;
}

type NodeDebug = {
  version?: string;
  versionError?: string;
  labels?: string[];
  labelsError?: string;
  health?: { status?: string; node?: string };
  healthError?: string;
};

export function DebugView({ config, configError, configErrorStatus, configLoading, reloadConfig, camera }: ReadOnlyViewProps) {
  const [debug, setDebug] = useState<NodeDebug>({});
  const [nonce, setNonce] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const version = fetch("/api/version").then(async (r) => {
        if (r.status === 401) {
          redirectToLogin();
          throw new Error("Signed out");
        }
        const text = await r.text().catch(() => "");
        if (!r.ok) {
          let message = text;
          try {
            const parsed = JSON.parse(text) as { message?: string };
            if (parsed?.message) message = parsed.message;
          } catch {
            /* plain text */
          }
          throw new Error(message || r.statusText || `HTTP ${r.status}`);
        }
        return text.trim();
      });
      const labels = api<string[]>("/api/labels");
      const health = api<{ status?: string; node?: string }>("/api/health");
      const [v, l, h] = await Promise.allSettled([version, labels, health]);
      if (cancelled) return;
      const next: NodeDebug = {};
      if (v.status === "fulfilled") next.version = v.value || undefined;
      else next.versionError = errText(v.reason);
      if (l.status === "fulfilled") next.labels = Array.isArray(l.value) ? l.value : [];
      else next.labelsError = errText(l.reason);
      if (h.status === "fulfilled") next.health = h.value;
      else next.healthError = errText(h.reason);
      setDebug(next);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reload = () => {
    reloadConfig();
    setNonce((n) => n + 1);
  };
  // A node without nvr.config has no camera configuration, but its version,
  // health and labels still work; show those with an honest notice in place
  // of the configuration-backed sections.
  const noConfig = !config && !configLoading && configError !== undefined && configErrorStatus === 404;
  if (!config && !noConfig) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reload} />
    ) : (
      <ConfigLoading />
    );
  }
  const cam = config && camera ? config.cameras?.[camera] : undefined;
  const detectorNames = Object.keys(config?.detectors ?? {});
  const model = config?.model ?? {};

  return (
    <Card className="settings-section-card" title="Debug">
      {!config && <ConfigError error={configError ?? ""} status={404} onReload={reload} />}
      {config && configError && (
        <ConfigError error={configError} status={configErrorStatus} onReload={reload} stale />
      )}
      <ReadOnlyNotice
        description={
          config
            ? "Debug views for live detectors and tracked objects are not implemented in Aerie yet. This page shows the version, health, labels, detectors and camera values the existing API returns."
            : "Debug views for live detectors and tracked objects are not implemented in Aerie yet. This node has no nvr.config, so only its version, health and labels are shown."
        }
      />

      <div className="settings-actions">
        <Button size="small" onClick={reload}>
          Reload
        </Button>
      </div>

      <h4 className="settings-subsection-heading">This node</h4>
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "version", label: "Version", children: debug.version ?? debug.versionError ?? "–" },
          {
            key: "health",
            label: "Health",
            children: debug.health ? `${debug.health.status ?? "–"}${debug.health.node ? ` · ${debug.health.node}` : ""}` : debug.healthError ?? "–",
          },
          { key: "model-type", label: "Model type", children: valueText(model.model_type) },
        ]}
      />

      <h4 className="settings-subsection-heading">Detectors</h4>
      {config ? (
        <>
          {detectorNames.length ? (
            <div className="settings-tag-row">
              {detectorNames.map((name) => (
                <Tag key={name}>{name}</Tag>
              ))}
            </div>
          ) : (
            <Typography.Text type="secondary">No detectors are configured.</Typography.Text>
          )}
          <SectionNote>Aerie does not run object detection yet; these detector names come from the configuration file.</SectionNote>
        </>
      ) : (
        <Typography.Text type="secondary">Detector names are not available without nvr.config.</Typography.Text>
      )}

      <h4 className="settings-subsection-heading">Labels</h4>
      {debug.labelsError ? (
        <Typography.Text type="secondary">{debug.labelsError}</Typography.Text>
      ) : debug.labels?.length ? (
        <div className="settings-tag-row">
          {debug.labels.map((label) => (
            <Tag key={label} color="blue">
              {label}
            </Tag>
          ))}
        </div>
      ) : (
        <Typography.Text type="secondary">
          {debug.labels ? "No labels are configured." : "Loading labels…"}
        </Typography.Text>
      )}

      <h4 className="settings-subsection-heading">Selected camera</h4>
      {cam ? (
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, sm: 2 }}
          items={[
            { key: "camera", label: "Camera", children: camera },
            { key: "object-detection", label: "Object detection", children: valueText(cam.detect?.enabled) },
            { key: "motion", label: "Motion detection", children: valueText(cam.motion?.enabled) },
            { key: "tracked", label: "Tracked labels", children: valueText(cam.objects?.track) },
            { key: "zones", label: "Zones", children: Object.keys(cam.zones ?? {}).length },
            {
              key: "masks",
              label: "Masks",
              children: maskList(cam.motion?.mask).length + maskList(cam.objects?.mask).length,
            },
          ]}
        />
      ) : (
        <Typography.Text type="secondary">
          {config ? "Select a camera to see its debug values." : "Camera debug values are not available without nvr.config."}
        </Typography.Text>
      )}

      <h4 className="settings-subsection-heading">Live tracked objects</h4>
      <Typography.Text type="secondary">
        Live tracked objects are not available: live object detection is not wired up yet.
      </Typography.Text>
    </Card>
  );
}

type UserRow = { username: string; role: string };

export function UsersView({}: ReadOnlyViewProps) {
  const [users, setUsers] = useState<UserRow[]>();
  const [profile, setProfile] = useState<UserRow>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const [u, p] = await Promise.allSettled([api<UserRow[]>("/api/users"), api<UserRow>("/api/profile")]);
      if (cancelled) return;
      setLoading(false);
      if (u.status === "fulfilled" && Array.isArray(u.value)) {
        setUsers(u.value);
        setError(undefined);
      } else {
        setUsers(undefined);
        setError(u.status === "rejected" ? errText(u.reason) : "Unexpected answer");
      }
      setProfile(p.status === "fulfilled" ? p.value : undefined);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const reload = () => setNonce((n) => n + 1);
  const columns: ColumnsType<UserRow> = [
    { title: "Username", dataIndex: "username", key: "username" },
    {
      title: "Role",
      dataIndex: "role",
      key: "role",
      render: (role: string) => <Tag color="blue">{role === "admin" ? "Admin" : valueText(role)}</Tag>,
    },
  ];

  return (
    <Card className="settings-section-card" title="User management">
      <ReadOnlyNotice description="Aerie signs in a single admin user whose password is the server's api.token. Adding, changing or removing users is not supported by the backend yet." />

      {loading ? (
        <Skeleton active paragraph={{ rows: 3 }} />
      ) : error ? (
        <Alert
          type="error"
          showIcon
          title="Users cannot be read"
          description={error}
          action={
            <Button size="small" onClick={reload}>
              Try again
            </Button>
          }
        />
      ) : (
        <>
          <Table
            size="small"
            rowKey="username"
            pagination={false}
            columns={columns}
            dataSource={users ?? []}
            locale={{ emptyText: "No users found." }}
          />
          <Descriptions
            bordered
            size="small"
            column={{ xs: 1, sm: 2 }}
            style={{ marginTop: 16 }}
            items={[
              { key: "current", label: "Signed in as", children: valueText(profile?.username ?? "admin") },
              { key: "role", label: "Role", children: valueText(profile?.role ?? "admin") },
              { key: "password", label: "Password", children: "Set by api.token in the configuration file", span: 2 },
            ]}
          />
        </>
      )}
    </Card>
  );
}

export function NotificationsView({ config, configError, configErrorStatus, configLoading, reloadConfig }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const notifications = config.notifications ?? {};
  return (
    <Card className="settings-section-card" title="Notification Settings">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="Aerie does not send web push notifications or store notification preferences yet. The values below are read from GET /api/config and cannot be changed here." />

      <ReadOnlySwitchRow
        id="notif-enabled"
        label="Notifications"
        help="Send push notifications to registered browsers and devices. Web push is not available in Aerie yet."
        checked={notifications.enabled}
      />
      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "enabled-config", label: "Enabled in configuration", children: valueText(notifications.enabled_in_config) },
          { key: "cooldown", label: "Cooldown (seconds)", children: valueText(notifications.cooldown) },
        ]}
      />
      <SectionNote>
        No devices are registered for notifications, and there is no API to register one or send a test notification yet.
      </SectionNote>
    </Card>
  );
}

export function PlusView({ config, configError, configErrorStatus, configLoading, reloadConfig }: ReadOnlyViewProps) {
  if (!config) {
    return configError && !configLoading ? (
      <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} />
    ) : (
      <ConfigLoading />
    );
  }
  const model = config.model ?? {};
  const cameras = Object.entries(config.cameras ?? {});
  const snapshotRows = cameras.map(([name, cam]) => ({
    key: name,
    name,
    snapshots: !!cam.snapshots?.enabled,
    cleanCopy: !!(cam.snapshots?.enabled && cam.snapshots?.clean_copy),
  }));
  const columns: ColumnsType<(typeof snapshotRows)[number]> = [
    { title: "Camera", dataIndex: "name", key: "name" },
    {
      title: "Snapshots",
      dataIndex: "snapshots",
      key: "snapshots",
      render: (on: boolean) => valueText(on),
    },
    {
      title: "Clean copy snapshots",
      dataIndex: "cleanCopy",
      key: "cleanCopy",
      render: (on: boolean) => valueText(on),
    },
  ];
  return (
    <Card className="settings-section-card" title="Plus">
      {configError && <ConfigError error={configError} status={configErrorStatus} onReload={reloadConfig} stale />}
      <ReadOnlyNotice description="Aerie does not connect to the Plus model service or validate a Plus key. The values below are read from GET /api/config and cannot be changed here." />

      <Descriptions
        bordered
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "enabled", label: "Plus service enabled", children: valueText(config.plus?.enabled) },
          { key: "model-type", label: "Model type", children: valueText(model.model_type) },
          {
            key: "model-size",
            label: "Model size",
            children: model.width && model.height ? `${model.width} × ${model.height}` : "–",
          },
          { key: "api-key", label: "API key", children: "Set in the configuration file; Aerie does not validate or store a Plus key here" },
        ]}
      />

      <h4 className="settings-subsection-heading">Snapshot configuration</h4>
      <p className="settings-section-intro">
        Submitting images to the Plus service needs snapshots and clean copy snapshots. These are read from each camera's
        configuration.
      </p>
      {snapshotRows.length ? (
        <Table size="small" pagination={false} rowKey="key" columns={columns} dataSource={snapshotRows} />
      ) : (
        <Typography.Text type="secondary">No cameras are configured.</Typography.Text>
      )}
    </Card>
  );
}

export function isReadOnlyPage(page: string | undefined): boolean {
  return (
    page === "enrichments" ||
    page === "camera-settings" ||
    page === "masks-zones" ||
    page === "motion-tuner" ||
    page === "debug" ||
    page === "users" ||
    page === "notifications" ||
    page === "plus"
  );
}

export function ReadOnlyPage({
  page,
  ...props
}: ReadOnlyViewProps & { page: string }) {
  switch (page) {
    case "enrichments":
      return <EnrichmentsView {...props} />;
    case "camera-settings":
      return <CameraSettingsView {...props} />;
    case "masks-zones":
      return <MasksZonesView {...props} />;
    case "motion-tuner":
      return <MotionTunerView {...props} />;
    case "debug":
      return <DebugView {...props} />;
    case "users":
      return <UsersView {...props} />;
    case "notifications":
      return <NotificationsView {...props} />;
    case "plus":
      return <PlusView {...props} />;
    default:
      return null;
  }
}

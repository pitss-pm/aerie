// Storage tab: backend, file size and retention for this node. Retention is
// independent of the settings read, so it stays usable when the backend and
// file size settings cannot be loaded.

import AlertsCard from "./AlertsCard";
import { Card, Skeleton, Typography } from "antd";
import BackendCard from "./BackendCard";
import BackupCard from "./BackupCard";
import FilesCard from "./FilesCard";
import LimitsCard from "./LimitsCard";
import RetentionCard, { RetentionUnavailable } from "./RetentionCard";
import TogetherSummary from "./TogetherSummary";
import { SettingsDraftsProvider, useFilesDraft, useRecDraft } from "./drafts";
import { useRetention } from "./useRetention";
import type { RetentionData, SettingsData } from "./types";

function StorageSettings({
  settings,
  retention,
  onSettingsChanged,
  reloadAll,
}: {
  settings: SettingsData;
  retention?: RetentionData;
  onSettingsChanged: () => Promise<unknown>;
  reloadAll: () => Promise<void>;
}) {
  const [files] = useFilesDraft(settings);
  const [rec] = useRecDraft(settings);
  return (
    <>
      <TogetherSummary
        settings={settings}
        segment={rec.segment}
        hot={rec.hot}
        minSize={files.minSize}
        maxWait={files.maxWait}
      />
      <BackendCard settings={settings} retention={retention} onSaved={reloadAll} />
      <FilesCard settings={settings} onSaved={onSettingsChanged} />
      <LimitsCard settings={settings} onSaved={onSettingsChanged} />
      <AlertsCard settings={settings} onSaved={onSettingsChanged} />
    </>
  );
}

export default function StorageTab({
  settings,
  loading,
  onSettingsChanged,
}: {
  settings?: SettingsData;
  loading?: boolean;
  onSettingsChanged: () => Promise<unknown>;
}) {
  const retention = useRetention();

  const reloadAll = async () => {
    await Promise.all([onSettingsChanged(), retention.reload()]);
  };

  return (
    <>
      {settings ? (
        <SettingsDraftsProvider settings={settings}>
          <StorageSettings
            settings={settings}
            retention={retention.data}
            onSettingsChanged={onSettingsChanged}
            reloadAll={reloadAll}
          />
        </SettingsDraftsProvider>
      ) : (
        <Card className="settings-section-card">
          {loading ? (
            <Skeleton active paragraph={{ rows: 5 }} />
          ) : (
            <Typography.Text type="secondary">Settings are not available right now.</Typography.Text>
          )}
        </Card>
      )}
      {retention.data ? (
        <RetentionCard data={retention.data} />
      ) : retention.error ? (
        <RetentionUnavailable error={retention.error} onRetry={() => void retention.reload()} />
      ) : null}
      <BackupCard />
    </>
  );
}

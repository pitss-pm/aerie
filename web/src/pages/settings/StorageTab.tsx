// Storage tab: backend, file size and retention for this node.

import BackendCard from "./BackendCard";
import FilesCard from "./FilesCard";
import RetentionCard, { RetentionUnavailable } from "./RetentionCard";
import { useRetention } from "./useRetention";
import type { SettingsData } from "./types";

export default function StorageTab({
  settings,
  onSettingsChanged,
}: {
  settings: SettingsData;
  onSettingsChanged: () => Promise<unknown>;
}) {
  const retention = useRetention();

  const reloadAll = async () => {
    await Promise.all([onSettingsChanged(), retention.reload()]);
  };

  return (
    <>
      <BackendCard settings={settings} retention={retention.data} onSaved={reloadAll} />
      <FilesCard settings={settings} onSaved={onSettingsChanged} />
      {retention.data ? (
        <RetentionCard data={retention.data} />
      ) : retention.error ? (
        <RetentionUnavailable
          message={retention.error.message}
          retryable={retention.error.status === 503}
          onRetry={() => void retention.reload()}
        />
      ) : null}
    </>
  );
}

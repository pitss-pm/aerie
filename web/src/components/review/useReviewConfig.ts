// useReviewConfig loads the node's /api/config document for Review: the clock
// format and timezone, configured zones and labels and camera groups. A
// failure is quiet and keeps the browser fallbacks in parseReviewConfig.

import { useCallback } from "react";
import { api } from "../../api";
import { usePolling } from "../../hooks/usePolling";
import type { ReviewConfigDoc } from "../../lib/review";

export function useReviewConfig() {
  const load = useCallback(() => api<ReviewConfigDoc>("/api/config"), []);
  const { data, error, reload } = usePolling(load, 60000);
  // ready means the config request has settled (loaded or failed), so the
  // first data request can already use its timezone instead of fetching twice.
  return { doc: data, error, reload, ready: data !== undefined || error !== undefined };
}

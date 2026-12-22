import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { usePolling } from "../hooks/usePolling";
import type { Overview } from "../hooks/useSystemOverview";
import {
  statusbarHealthy,
  statusbarModel,
  type BarIconName,
  type BarItem,
  STORAGE_TO,
} from "../lib/statusbar";

// Exact icon paths from the deployed menu.js so the bar looks the same.
const ICONS: Record<BarIconName, string> = {
  mesh: "M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10.600 7.700 6.400 16.300M13.400 7.700l4.200 8.600M8 19h8",
  storage: "M4 5c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3zM4 5v14c0 1.700 3.600 3 8 3s8-1.300 8-3V5M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3",
  cpu: "M6 6h12v12H6zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4",
  net: "M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4",
  disk: "M3 13h18v7H3zM3 13l3-9h12l3 9M7 16.500h.01",
  battery: "M2 7h17v10H2zM22 11v2M6 11v2M10 11v2",
  temp: "M14 14.760V3.500a2.500 2.500 0 0 0-5 0v11.260a4.500 4.500 0 1 0 5 0z",
};
const CHECK = "M20 6 9 17l-5-5";
const WARN = "M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z";

function Icon({ d }: { d: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: "0 0 auto" }}
    >
      <path d={d} />
    </svg>
  );
}

type Answer = { overview: Overview; health: string | null };

const FAILED: BarItem = {
  id: "storage",
  icon: "storage",
  to: STORAGE_TO,
  text: "Aerie does not answer",
  title: "Trying again",
  bad: true,
};

// StatusBar is the fixed 32px bottom bar shown on every page. It owns its own
// 2s serial overview poll (paused while the tab is hidden, refreshed at once
// when shown again), matching menu.js:148-158.
export default function StatusBar() {
  const [tight, setTight] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setTight(window.innerWidth < 640);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const load = useCallback(async (): Promise<Answer> => {
    const overview = await api<Overview>("/api/aerie/overview");
    let health: string | null = null;
    try {
      const h = await api<{ status?: string }>("/api/health");
      health = h && typeof h.status === "string" ? h.status : null;
    } catch {
      health = null;
    }
    return { overview, health };
  }, []);

  const { data, error } = usePolling(load, 2000, { pauseWhenHidden: true, serial: true });
  const failed = !!error;

  const model = data ? statusbarModel(data.overview, tight) : [];
  let items: BarItem[] = model;
  if (failed) {
    items = [FAILED, ...model.filter((i) => i.id !== "storage")];
  }

  const showHealth = !!data || failed;
  const healthy = !failed && data ? statusbarHealthy(data.overview, data.health) : false;
  const healthText = healthy ? (tight ? "Healthy" : "System is healthy") : tight ? "Attention" : "System needs attention";
  const healthTitle = healthy ? "System is healthy" : "System needs attention";

  return (
    <footer className="statusbar">
      <div id="aerie-bar" role="status" aria-live="off" aria-label="System status">
        {items.map((item) => (
          <Link
            key={item.id}
            to={item.to}
            title={item.title}
            aria-label={item.title}
            className={`statusbar-item${item.bad ? " bad" : ""}`}
          >
            <Icon d={ICONS[item.icon]} />
            <span>{item.text}</span>
          </Link>
        ))}
      </div>
      {showHealth && (
        <span
          className={`statusbar-health ${healthy ? "ok" : "warn"}`}
          title={healthTitle}
          aria-label={healthTitle}
        >
          <Icon d={healthy ? CHECK : WARN} />
          <span>{healthText}</span>
        </span>
      )}
    </footer>
  );
}

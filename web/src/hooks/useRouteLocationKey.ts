import { useLocation } from "react-router-dom";

// useRouteLocationKey changes on every React Router navigation, including a
// Link click that targets the path the app is already showing (for example
// re-clicking the active rail item). Pages that keep part of their view state
// in the URL query use it as a change signal next to their router-less
// hashchange/popstate listeners. It must be called inside a router; pages
// render a small routed wrapper only when one is present.
export function useRouteLocationKey(): string {
  const location = useLocation();
  return `${location.key}|${location.pathname}${location.search}`;
}

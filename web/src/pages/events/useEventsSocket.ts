// useEventsSocket listens to the node's /ws events topic so new, updated and
// ended events reach the page right away instead of waiting for the next poll.
// It reconnects with backoff and can be switched off (Live paused), leaving
// the 10 second poll as the fallback.

import { useEffect, useRef, useState } from "react";

export type EventSocketMessage = {
  type: "new" | "update" | "end";
  before?: unknown;
  after?: unknown;
};

export type SocketStatus = "off" | "connecting" | "open" | "reconnecting";

// eventsSocketUrl is the websocket URL of the node serving the page.
export function eventsSocketUrl(loc: Pick<Location, "protocol" | "host"> = window.location): string {
  return `${loc.protocol === "https:" ? "wss:" : "ws:"}//${loc.host}/ws`;
}

// parseEventsMessage reads one websocket frame; it returns undefined for other
// topics or frames that are not events.
export function parseEventsMessage(raw: unknown): EventSocketMessage | undefined {
  if (typeof raw !== "string") return undefined;
  let frame: unknown;
  try {
    frame = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!frame || typeof frame !== "object") return undefined;
  const { topic, payload } = frame as { topic?: unknown; payload?: unknown };
  if (topic !== "events") return undefined;
  let body: unknown = payload;
  if (typeof payload === "string") {
    try {
      body = JSON.parse(payload);
    } catch {
      return undefined;
    }
  }
  if (!body || typeof body !== "object") return undefined;
  const type = (body as { type?: unknown }).type;
  if (type !== "new" && type !== "update" && type !== "end") return undefined;
  const b = body as { before?: unknown; after?: unknown };
  return { type, before: b.before, after: b.after };
}

export const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];

// useEventsSocket calls onEvent for every events message while enabled. It
// reconnects after a close, backing off up to 30 seconds.
export function useEventsSocket(enabled: boolean, onEvent: (message: EventSocketMessage) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [status, setStatus] = useState<SocketStatus>(enabled ? "connecting" : "off");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || typeof WebSocket === "undefined") {
      setStatus("off");
      return;
    }
    let stopped = false;
    let ws: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;

    const connect = () => {
      if (stopped) return;
      setStatus(retries === 0 ? "connecting" : "reconnecting");
      try {
        ws = new WebSocket(eventsSocketUrl());
      } catch {
        schedule();
        return;
      }
      ws.onopen = () => {
        if (stopped) return;
        retries = 0;
        setStatus("open");
      };
      ws.onmessage = (ev) => {
        if (stopped) return;
        const msg = parseEventsMessage(ev.data);
        if (msg) handler.current(msg);
      };
      ws.onerror = () => {
        // onclose follows and schedules the next try.
      };
      ws.onclose = () => {
        if (stopped) return;
        schedule();
      };
    };

    const schedule = () => {
      if (stopped) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(retries, RECONNECT_DELAYS_MS.length - 1)];
      retries++;
      setStatus("reconnecting");
      timer = setTimeout(connect, delay);
    };

    connect();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      if (ws) {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        try {
          ws.close();
        } catch {
          // already closed
        }
      }
      setStatus("off");
    };
  }, [enabled, attempt]);

  return { status, reconnect: () => setAttempt((n) => n + 1) };
}

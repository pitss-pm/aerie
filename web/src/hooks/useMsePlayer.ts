import { useEffect, useRef } from "react";

// useMsePlayer plays a camera's live stream in the returned video element.
// The server sends fragmented MP4 over a websocket and the browser plays it
// with Media Source Extensions. It reconnects on its own and drops old
// buffered video so memory stays bounded.
export function useMsePlayer(camera: string, onState?: (state: string) => void) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let stopped = false;
    let ws: WebSocket | null = null;

    const open = () => {
      if (stopped) return;
      ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/live/mse/api/ws?src=" + encodeURIComponent(camera));
      ws.binaryType = "arraybuffer";
      let buffer: SourceBuffer | null = null;
      const queue: Uint8Array<ArrayBuffer>[] = [];

      const push = () => {
        if (!buffer || buffer.updating || queue.length === 0) return;
        try {
          buffer.appendBuffer(queue.shift()!);
        } catch (e) {
          if (e instanceof DOMException && e.name === "QuotaExceededError") queue.splice(0, queue.length - 2);
          else if (!(e instanceof DOMException && e.name === "InvalidStateError")) console.warn(e);
        }
      };
      const trim = () => {
        if (!buffer || buffer.updating || el.buffered.length === 0) return;
        const end = el.buffered.end(el.buffered.length - 1);
        if (end - el.currentTime > 30) {
          try {
            buffer.remove(el.currentTime - 3, end - 20);
          } catch {
            /* removed at the next chance */
          }
        }
      };

      ws.onopen = () => ws?.send(JSON.stringify({ type: "mse", value: "avc1,hvc1" }));
      ws.onmessage = (e) => {
        if (typeof e.data === "string") {
          const m = JSON.parse(e.data) as { type: string; value: string };
          if (m.type === "mse") {
            const source = new MediaSource();
            el.src = URL.createObjectURL(source);
            source.addEventListener(
              "sourceopen",
              () => {
                buffer = source.addSourceBuffer(m.value);
                buffer.addEventListener("updateend", () => {
                  push();
                  trim();
                });
                el.play().catch(() => {});
                onState?.("live");
                push();
              },
              { once: true },
            );
          } else if (m.type === "error") {
            onState?.(m.value);
          }
          return;
        }
        queue.push(new Uint8Array(e.data as ArrayBuffer));
        push();
      };
      ws.onclose = () => {
        onState?.("reconnecting");
        if (!stopped) setTimeout(open, 2000);
      };
      ws.onerror = () => ws?.close();
    };
    open();
    return () => {
      stopped = true;
      ws?.close();
    };
  }, [camera, onState]);

  return video;
}

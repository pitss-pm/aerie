// Speak into a camera: live talk one way, a call that also plays the camera's
// sound, or a recorded voice message.
import { useEffect, useRef, useState } from "react";
import { Button, Popover, Typography } from "antd";
import { AudioOutlined, PhoneOutlined, SendOutlined, UploadOutlined } from "@ant-design/icons";
import { join, micAllowed, openMic, readRecording, RATE } from "../lib/voice";
import { request } from "../pages/settings/api";

type Mode = "talk" | "call" | "record";

type Props = {
  camera: string;
  title: string;
  placement?: "top" | "bottom";
  onCall?: (on: boolean) => void;
};

export default function TalkPad({ camera, title, placement = "top", onCall }: Props) {
  const [mode, setMode] = useState<Mode>();
  const [message, setMessage] = useState<Int16Array>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const [httpsPort, setHttpsPort] = useState(0);
  const stopRef = useRef<() => void>(undefined);
  const file = useRef<HTMLInputElement>(null);
  const path = `/api/aerie/talk/${encodeURIComponent(camera)}`;

  const stop = () => {
    stopRef.current?.();
    stopRef.current = undefined;
  };
  useEffect(() => stop, []);

  const live = async (next: "talk" | "call") => {
    stop();
    setStatus("Opening the camera's speaker…");
    setMode(next);
    let closeMic: (() => void) | undefined;
    let ws: WebSocket | undefined;
    let over = false;
    const end = (why?: string) => {
      if (over) return;
      over = true;
      closeMic?.();
      ws?.close();
      if (next === "call") onCall?.(false);
      stopRef.current = undefined;
      setMode(undefined);
      setStatus(why);
    };
    stopRef.current = () => end();
    try {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}/ws`);
      ws.onclose = () => end("The call ended.");
      ws.onmessage = async (e) => {
        const reply = JSON.parse(String(e.data)) as { ready?: boolean; error?: string };
        if (reply.error) return end(reply.error);
        if (!reply.ready) return;
        try {
          closeMic = await openMic((pcm) => {
            // Drop sound rather than let it queue up behind a slow link.
            if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < RATE) ws.send(pcm.buffer as ArrayBuffer);
          });
        } catch {
          return end("The microphone could not be opened.");
        }
        if (over) return closeMic();
        if (next === "call") onCall?.(true);
        setStatus(next === "call" ? "In a call: you can hear and be heard." : "Talking: the camera hears you.");
      };
    } catch {
      end("The connection could not be opened.");
    }
  };

  const record = async () => {
    stop();
    setMessage(undefined);
    const chunks: Int16Array[] = [];
    try {
      const closeMic = await openMic((pcm) => chunks.push(pcm));
      const finish = () => {
        closeMic();
        stopRef.current = undefined;
        setMode(undefined);
        setMessage(join(chunks));
        setStatus(undefined);
      };
      stopRef.current = finish;
      setMode("record");
      setStatus("Recording…");
    } catch {
      setStatus("The microphone could not be opened.");
    }
  };

  const send = async (pcm: Int16Array) => {
    setBusy(true);
    setStatus("Sending…");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: pcm.buffer as ArrayBuffer,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        throw new Error(body.message ?? body.error ?? `The server answered ${res.status}.`);
      }
      setMessage(undefined);
      setStatus("Message sent to the camera.");
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const chosen = async (picked?: File) => {
    if (!picked) return;
    try {
      await send(await readRecording(picked));
    } catch {
      setStatus("This file could not be read as sound.");
    }
  };

  const mic = micAllowed();
  const seconds = message ? Math.round(message.length / RATE) : 0;

  return (
    <Popover
      trigger="click"
      placement={placement}
      title={`Talk to ${title}`}
      onOpenChange={(open) => {
        if (open && !mic) void request<{ https_port: number }>("/api/aerie/talk").then((d) => setHttpsPort(d.https_port)).catch(() => undefined);
      }}
      content={
        <div className="say-pad">
          {mode === "talk" || mode === "call" ? (
            <Button danger type="primary" onClick={stop}>
              {mode === "call" ? "Hang up" : "Stop talking"}
            </Button>
          ) : (
            <div className="say-actions">
              <Button icon={<AudioOutlined />} disabled={!mic || !!mode} onClick={() => void live("talk")}>
                Talk
              </Button>
              <Button icon={<PhoneOutlined />} disabled={!mic || !!mode} onClick={() => void live("call")}>
                Two-way call
              </Button>
            </div>
          )}

          <Typography.Text strong>Voice message</Typography.Text>
          <div className="say-actions">
            {mode === "record" ? (
              <Button danger onClick={stop}>
                Stop recording
              </Button>
            ) : (
              <Button icon={<AudioOutlined />} disabled={!mic || !!mode || busy} onClick={() => void record()}>
                Record
              </Button>
            )}
            <Button icon={<UploadOutlined />} disabled={!!mode || busy} onClick={() => file.current?.click()}>
              Send a file
            </Button>
            <input
              ref={file}
              type="file"
              accept="audio/*"
              hidden
              aria-label={`Sound file for ${title}`}
              onChange={(e) => {
                void chosen(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          {message && (
            <Button type="primary" icon={<SendOutlined />} loading={busy} onClick={() => void send(message)}>
              Send {seconds}s message
            </Button>
          )}

          {!mic && (
            <Typography.Text type="secondary">
              The microphone needs HTTPS.{" "}
              {httpsPort ? (
                <a href={`https://${location.hostname}:${httpsPort}${location.pathname}${location.hash}`}>Open the secure page</a>
              ) : (
                "Set api.tls_listen on the server."
              )}
            </Typography.Text>
          )}
          <div role="status">{status}</div>
        </div>
      }
    >
      <Button
        size="small"
        type={mode ? "primary" : "text"}
        danger={!!mode}
        icon={<PhoneOutlined />}
        aria-label={`Talk to ${title}`}
      />
    </Popover>
  );
}

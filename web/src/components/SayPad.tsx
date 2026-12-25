// Types a sentence and has a camera's speaker say it.
import { useState } from "react";
import { Button, Input, Popover, Select } from "antd";
import { NotificationOutlined } from "@ant-design/icons";
import { request } from "../pages/settings/api";

type SayStatus = { available: boolean; voices: string[]; max_length: number };

const voiceNames: Record<string, string> = { en: "English", "en-us": "English (US)", hi: "Hindi" };

let status: Promise<SayStatus | undefined> | undefined;

// clearSayStatus forgets what the server said it can do (used by tests).
export function clearSayStatus() {
  status = undefined;
}

export default function SayPad({ camera, title, placement = "top" }: { camera: string; title: string; placement?: "top" | "bottom" }) {
  const [can, setCan] = useState<SayStatus>();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("en");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>();

  // Asked once, when the first card needs it.
  const load = () => {
    status ??= request<SayStatus>("/api/aerie/say").catch(() => undefined);
    void status.then((s) => setCan(s ?? { available: false, voices: [], max_length: 0 }));
  };

  const say = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      await request(`/api/aerie/say/${encodeURIComponent(camera)}`, "POST", { text, voice });
      setResult("Sent to the camera.");
    } catch (e) {
      setResult((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      trigger="click"
      placement={placement}
      title={`Speak through ${title}`}
      onOpenChange={(open) => open && load()}
      content={
        can && !can.available ? (
          <div className="say-pad">This server cannot make speech: it needs espeak-ng and ffmpeg.</div>
        ) : (
          <div className="say-pad">
            <Input.TextArea
              aria-label={`Text for ${title}`}
              placeholder="Type what the camera should say"
              value={text}
              maxLength={can?.max_length || 300}
              autoSize={{ minRows: 2, maxRows: 4 }}
              onChange={(e) => setText(e.target.value)}
              onPressEnter={(e) => {
                e.preventDefault();
                void say();
              }}
            />
            <div className="say-actions">
              <Select
                aria-label="Voice"
                value={voice}
                onChange={setVoice}
                options={(can?.voices ?? ["en"]).map((v) => ({ value: v, label: voiceNames[v] ?? v }))}
              />
              <Button type="primary" loading={busy} disabled={!text.trim()} onClick={() => void say()}>
                Speak
              </Button>
            </div>
            <div role="status">{result}</div>
          </div>
        )
      }
    >
      <Button size="small" type="text" icon={<NotificationOutlined />} aria-label={`Speak through ${title}`} />
    </Popover>
  );
}

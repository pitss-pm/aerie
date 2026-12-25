// Pan and tilt buttons for a camera that can be moved over ONVIF. A camera
// moves while a button is held; the server stops it anyway after two seconds.
import { useEffect, useRef, useState } from "react";
import { Button, Popover, Tooltip } from "antd";
import { AimOutlined, CaretDownOutlined, CaretLeftOutlined, CaretRightOutlined, CaretUpOutlined } from "@ant-design/icons";
import { request } from "../pages/settings/api";

type Status = { available: boolean; reason?: string };

const SPEED = 0.5;

const moves = [
  { key: "up", label: "Up", pan: 0, tilt: SPEED, icon: <CaretUpOutlined /> },
  { key: "left", label: "Left", pan: -SPEED, tilt: 0, icon: <CaretLeftOutlined /> },
  { key: "right", label: "Right", pan: SPEED, tilt: 0, icon: <CaretRightOutlined /> },
  { key: "down", label: "Down", pan: 0, tilt: -SPEED, icon: <CaretDownOutlined /> },
];

export default function PtzPad({ camera, title, placement = "top" }: { camera: string; title: string; placement?: "top" | "bottom" }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState<string>();
  const moving = useRef(false);
  // Requests are sent one after another, so that a stop never overtakes its move.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const url = `/api/aerie/ptz/${encodeURIComponent(camera)}`;

  useEffect(() => {
    let alive = true;
    request<Status>(url)
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus({ available: false }));
    return () => {
      alive = false;
    };
  }, [url]);

  const send = (pan: number, tilt: number) => {
    queue.current = queue.current
      .then(() => request(url, "POST", { pan, tilt }))
      .then(() => setError(undefined))
      .catch((e: Error) => setError(e.message));
  };
  const start = (pan: number, tilt: number) => {
    moving.current = true;
    send(pan, tilt);
  };
  const stop = () => {
    if (!moving.current) return;
    moving.current = false;
    send(0, 0);
  };

  // A server without the route, or a camera that cannot be asked, shows nothing.
  if (!status || (!status.available && !status.reason)) return null;
  if (!status.available) {
    return (
      <Tooltip title={status.reason}>
        <Button size="small" type="text" disabled icon={<AimOutlined />} aria-label={`Move ${title} (unavailable)`} />
      </Tooltip>
    );
  }
  return (
    <Popover
      trigger="click"
      placement={placement}
      title={`Move ${title}`}
      onOpenChange={(open) => !open && stop()}
      content={
        <div className="ptz-pad">
          {moves.map((m) => (
            <Button
              key={m.key}
              className={`ptz-${m.key}`}
              icon={m.icon}
              aria-label={`${m.label}: ${title}`}
              onPointerDown={(e) => {
                if (e.button === 0) start(m.pan, m.tilt);
              }}
              onPointerUp={stop}
              onPointerLeave={stop}
              onPointerCancel={stop}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !e.repeat) start(m.pan, m.tilt);
              }}
              onKeyUp={stop}
              onBlur={stop}
            />
          ))}
          <div className="ptz-note" role="status">
            {error ?? "Hold to move"}
          </div>
        </div>
      }
    >
      <Button size="small" type="text" icon={<AimOutlined />} aria-label={`Move ${title}`} />
    </Popover>
  );
}

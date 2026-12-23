// Marks a camera that accepts the ONVIF login.
import { useEffect, useState } from "react";
import { Tag } from "antd";
import { request } from "../pages/settings/api";

export default function OnvifTag({ camera }: { camera: string }) {
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    let alive = true;
    setSupported(false);
    request<{ supported: boolean }>(`/api/aerie/onvif/${encodeURIComponent(camera)}`)
      .then((s) => alive && setSupported(s?.supported === true))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [camera]);

  return supported ? <Tag color="blue">ONVIF</Tag> : null;
}

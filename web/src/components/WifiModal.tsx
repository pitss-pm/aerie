import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Input, Modal, Radio, Space, Spin, Tag } from "antd";
import { api } from "../api";

export type WifiNetwork = { ssid: string; signal: number; secure: boolean; active: boolean; known: boolean };

// WifiModal lists the networks the server can see and joins the chosen one.
export default function WifiModal({ onClose }: { onClose: () => void }) {
  const [networks, setNetworks] = useState<WifiNetwork[]>();
  const [ssid, setSsid] = useState<string>();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [joining, setJoining] = useState(false);
  const [scanning, setScanning] = useState(false);

  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const answer = await api<{ networks: WifiNetwork[] }>("/api/aerie/wifi");
      setNetworks(answer.networks);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void scan();
  }, [scan]);

  const chosen = networks?.find((n) => n.ssid === ssid);
  const needsPassword = !!chosen && chosen.secure && !chosen.known;
  const ready = !!chosen && !chosen.active && (!needsPassword || password.length >= 8);

  const join = async () => {
    if (!chosen) return;
    setJoining(true);
    setError("");
    setDone("");
    try {
      await api("/api/aerie/wifi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ssid: chosen.ssid, password }),
      });
      setDone(`Connected to ${chosen.ssid}`);
      setPassword("");
      await scan();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJoining(false);
    }
  };

  return (
    <Modal
      open
      title="Wi-Fi network"
      onCancel={onClose}
      footer={[
        <Button key="scan" onClick={() => void scan()} loading={scanning} disabled={joining}>
          Scan again
        </Button>,
        <Button key="join" type="primary" onClick={() => void join()} loading={joining} disabled={!ready}>
          Connect
        </Button>,
      ]}
    >
      <Space direction="vertical" style={{ width: "100%" }}>
        <span>The wired connection stays. Cameras reached over Wi-Fi drop if the new network cannot see them.</span>
        {error && <Alert type="error" showIcon message={error} />}
        {done && <Alert type="success" showIcon message={done} />}
        {!networks && scanning && <Spin />}
        {networks?.length === 0 && <span>No networks found</span>}
        <Radio.Group
          value={ssid}
          onChange={(e) => {
            setSsid(e.target.value as string);
            setPassword("");
          }}
        >
          <Space direction="vertical">
            {networks?.map((n) => (
              <Radio key={n.ssid} value={n.ssid}>
                {n.ssid} · {n.signal}%{n.secure ? " · secured" : " · open"} {n.active && <Tag color="green">connected</Tag>}
                {!n.active && n.known && <Tag>saved</Tag>}
              </Radio>
            ))}
          </Space>
        </Radio.Group>
        {chosen && chosen.secure && !chosen.active && (
          <Input.Password
            aria-label="Wi-Fi password"
            placeholder={chosen.known ? "Saved password" : "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onPressEnter={() => ready && void join()}
            autoComplete="off"
          />
        )}
      </Space>
    </Modal>
  );
}

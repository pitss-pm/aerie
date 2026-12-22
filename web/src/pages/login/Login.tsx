// The sign-in page, served at /login. It renders on its own, without the
// shell, because nothing else in the app can be read without a session.

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Form, Input, Typography, type InputRef } from "antd";
import { browserNav, safeNextPath } from "../../api";
import "./login.css";

async function signIn(user: string, password: string): Promise<void> {
  let r: Response;
  try {
    r = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user, password }),
    });
  } catch {
    throw new Error("The node cannot be reached.");
  }
  if (r.ok) return;
  if (r.status === 401) throw new Error("Login failed. Check the API token.");
  if (r.status === 429) throw new Error("Too many attempts. Try again in a minute.");
  const data = await r.json().catch(() => null);
  throw new Error(data?.message || "Sign in failed.");
}

export default function Login() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const password = useRef<InputRef>(null);

  useEffect(() => {
    document.title = "Sign in - Aerie";
  }, []);

  const submit = async (values: { user?: string; password?: string }) => {
    setError("");
    setBusy(true);
    try {
      await signIn((values.user ?? "").trim(), values.password ?? "");
      // Only same-origin local paths are followed after sign in.
      browserNav.replace(safeNextPath(new URLSearchParams(window.location.search).get("next")) ?? "/aerie/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      password.current?.focus({ cursor: "all" });
    }
  };

  return (
    <main className="login-page">
      <Card className="login-card">
        <div className="brand">
          <img src="/aerie/logo.svg" alt="" width={32} height={32} />
          <span>Aerie</span>
        </div>
        <Typography.Title level={1}>Sign in</Typography.Title>
        <Typography.Paragraph type="secondary">
          Enter the node's API token as the password for the <strong>admin</strong> user.
        </Typography.Paragraph>
        <Form layout="vertical" requiredMark={false} initialValues={{ user: "admin" }} onFinish={submit}>
          <Form.Item label="User" name="user">
            <Input autoComplete="username" autoCapitalize="none" spellCheck={false} />
          </Form.Item>
          <Form.Item label="Password (API token)" name="password">
            <Input.Password ref={password} autoComplete="current-password" autoFocus />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>
            Sign in
          </Button>
        </Form>
        {error && <Alert className="login-error" type="error" message={error} />}
        <a className="login-back" href="/aerie/">
          ← Back to cameras
        </a>
      </Card>
    </main>
  );
}

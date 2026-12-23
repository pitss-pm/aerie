import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BackupCard, { type BackupRecord } from "./BackupCard";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const rec: BackupRecord = {
  id: "20260102T030405Z-abc",
  created: "2026-01-02T03:04:05Z",
  app: "test",
  size: 2_000_000,
  contents: ["aerie.db", "settings.yaml", "retention.json"],
};

type Answer = (url: string, init?: RequestInit) => ReturnType<typeof jsonResponse>;

// clickPopconfirmOk clicks the confirm button inside the open popover, which
// shares its label with the trigger that opened it.
async function clickPopconfirmOk(user: ReturnType<typeof userEvent.setup>, label: string) {
  await waitFor(() => {
    if (!document.querySelector(".ant-popover:not(.ant-popover-hidden)")) throw new Error("no popover");
  });
  const popover = document.querySelector(".ant-popover:not(.ant-popover-hidden)") as HTMLElement;
  const buttons = Array.from(popover.querySelectorAll("button"));
  const ok = buttons.find((b) => b.textContent?.includes(label));
  if (!ok) throw new Error(`no ${label} button in popover`);
  await user.click(ok);
}

beforeEach(() => stubAntdEnvironment());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function run(answer: Answer) {
  const fetchMock = stubFetch(answer);
  render(<BackupCard />);
  return fetchMock;
}

describe("BackupCard", () => {
  it("lists existing backups with size and contents", async () => {
    run((url, init) => {
      if (url === "/api/aerie/backups" && (init?.method ?? "GET") === "GET") return jsonResponse({ backups: [rec] });
      throw new Error(`unexpected ${init?.method} ${url}`);
    });
    expect(await screen.findByText(/cameras & keys, settings, retention & storage/)).toBeInTheDocument();
    expect(screen.getByText(/1.9 MB/)).toBeInTheDocument();
  });

  it("creates a backup and reloads the list", async () => {
    const user = userEvent.setup();
    let backups: BackupRecord[] = [];
    const fetchMock = run((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/backups" && method === "GET") return jsonResponse({ backups });
      if (url === "/api/aerie/backups" && method === "POST") {
        backups = [rec];
        return jsonResponse(rec);
      }
      throw new Error(`unexpected ${method} ${url}`);
    });
    await screen.findByText("No backups yet.");
    await user.click(screen.getByRole("button", { name: "Back up now" }));
    expect(await screen.findByText(/A new backup was saved/)).toBeInTheDocument();
    // The list reloaded and now shows the new backup.
    expect(await screen.findByText(/cameras & keys/)).toBeInTheDocument();
    const posts = fetchMock.mock.calls.filter(([u, i]) => u === "/api/aerie/backups" && i?.method === "POST");
    expect(posts).toHaveLength(1);
  });

  it("writes the YAML config file and reports the path", async () => {
    const user = userEvent.setup();
    run((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/backups" && method === "GET") return jsonResponse({ backups: [] });
      if (url === "/api/aerie/config/yaml" && method === "POST") return jsonResponse({ path: "/config/config.yml" });
      throw new Error(`unexpected ${method} ${url}`);
    });
    await screen.findByText("No backups yet.");
    await user.click(screen.getByRole("button", { name: "Update the YAML config file" }));
    expect(await screen.findByText(/\/config\/config\.yml/)).toBeInTheDocument();
  });

  it("shows the backend's error when writing the YAML fails", async () => {
    const user = userEvent.setup();
    run((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/backups" && method === "GET") return jsonResponse({ backups: [] });
      if (url === "/api/aerie/config/yaml" && method === "POST")
        return jsonResponse({ message: "the configuration was not read from a writable file" }, 400);
      throw new Error(`unexpected ${method} ${url}`);
    });
    await screen.findByText("No backups yet.");
    await user.click(screen.getByRole("button", { name: "Update the YAML config file" }));
    expect(await screen.findByText(/not read from a writable file/)).toBeInTheDocument();
  });

  it("restores a backup only after confirming, and warns about the restart", async () => {
    const user = userEvent.setup();
    const fetchMock = run((url, init) => {
      const method = init?.method ?? "GET";
      if (url === "/api/aerie/backups" && method === "GET") return jsonResponse({ backups: [rec] });
      if (url.endsWith("/restore") && method === "POST") return jsonResponse({ restart_needed: true, restored: ["aerie.db"] });
      throw new Error(`unexpected ${method} ${url}`);
    });
    await screen.findByText(/cameras & keys/);
    // Opening the confirm does not restore on its own.
    await user.click(screen.getByRole("button", { name: "Restore" }));
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/restore"))).toBe(false);
    await clickPopconfirmOk(user, "Restore");
    expect(await screen.findByText(/Restart Aerie/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith("/restore") && i?.method === "POST")).toBe(true);
  });

  it("surfaces a load failure", async () => {
    run((url, init) => {
      if (url === "/api/aerie/backups" && (init?.method ?? "GET") === "GET")
        return jsonResponse({ message: "storage down" }, 503);
      throw new Error(`unexpected ${init?.method} ${url}`);
    });
    expect(await screen.findByText("storage down")).toBeInTheDocument();
  });
});

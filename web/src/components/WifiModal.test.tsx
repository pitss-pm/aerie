import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import StatusBar from "./StatusBar";
import { statusbarModel } from "../lib/statusbar";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";
import { makeBarOverview } from "../test/statusbar";

const overview = makeBarOverview({
  network: {
    addresses: [
      { interface: "eth0", ip: "192.168.1.5", kind: "lan" },
      { interface: "wg", ip: "10.0.0.2", kind: "other" },
    ],
    clients: 2,
    wifi: true,
  },
});

const networks = [
  { ssid: "Home", signal: 80, secure: true, active: true, known: true },
  { ssid: "Guest", signal: 60, secure: true, active: false, known: false },
];

beforeEach(() => stubAntdEnvironment());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("status bar network items", () => {
  it("shows the address, Wi-Fi and the number of clients", () => {
    const items = statusbarModel(overview, false);
    expect(items.find((i) => i.id === "ip")?.text).toBe("IP 192.168.1.5");
    expect(items.find((i) => i.id === "ip")?.title).toContain("10.0.0.2 (wg)");
    expect(items.find((i) => i.id === "wifi")?.action).toBe("wifi");
    expect(items.find((i) => i.id === "clients")?.text).toBe("2 clients");
  });

  it("shows none of them for a node that does not say", () => {
    const ids = statusbarModel(makeBarOverview(), false).map((i) => i.id);
    expect(ids).not.toEqual(expect.arrayContaining(["ip", "wifi", "clients"]));
  });

  it("offers Wi-Fi only when the node does", () => {
    const off = makeBarOverview({ network: { ...overview.network!, wifi: false } });
    expect(statusbarModel(off, false).some((i) => i.id === "wifi")).toBe(false);
  });
});

describe("choosing Wi-Fi", () => {
  it("lists networks, asks for a password and joins", async () => {
    let posted: unknown;
    let refuse = true;
    stubFetch((url, init) => {
      if (url === "/api/aerie/overview") return jsonResponse(overview);
      if (url === "/api/health") return jsonResponse({ status: "ok" });
      if (url === "/api/aerie/wifi" && init?.method === "POST") {
        posted = JSON.parse(init.body as string);
        return refuse ? jsonResponse({ message: "could not join Guest" }, 502) : jsonResponse({ success: true });
      }
      if (url === "/api/aerie/wifi") return jsonResponse({ networks });
      throw new Error(`unexpected request ${url}`);
    });
    render(
      <MemoryRouter>
        <StatusBar />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Choose the Wi-Fi network" }));
    const connect = await screen.findByRole("button", { name: "Connect" });
    fireEvent.click(await screen.findByRole("radio", { name: /Guest/ }));
    expect(connect).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Wi-Fi password"), { target: { value: "password1" } });

    fireEvent.click(connect);
    await screen.findByText("could not join Guest");
    expect(posted).toEqual({ ssid: "Guest", password: "password1" });

    refuse = false;
    fireEvent.click(connect);
    await waitFor(() => expect(screen.getByText("Connected to Guest")).toBeInTheDocument());
  });
});

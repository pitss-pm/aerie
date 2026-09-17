import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Settings from "./Settings";
import { makeConfig, makeSettings } from "./settings/testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

function textResponse(body: string, status = 200, statusText = "OK"): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  const combo = screen.getByLabelText(label);
  await user.click(combo);
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

function stubViewsFetch(overrides: Record<string, () => Response> = {}) {
  return stubFetch((url, init) => {
    if (overrides[url]) return overrides[url]();
    if (url === "/api/aerie/settings" && (!init || init.method === "GET")) return jsonResponse(makeSettings());
    if (url === "/api/config") return jsonResponse(makeConfig());
    if (url === "/api/users") return jsonResponse([{ username: "admin", role: "admin" }]);
    if (url === "/api/profile") return jsonResponse({ username: "admin", role: "admin" });
    if (url === "/api/labels") return jsonResponse(["person", "car"]);
    if (url === "/api/health") return jsonResponse({ status: "ok", node: "lab" });
    if (url === "/api/version") return textResponse("0.16.3-aerie\n");
    throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
  });
}

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Settings navigation and read-only views", () => {
  const expectedTabs = [
    "Cameras",
    "Storage",
    "Memory",
    "Features",
    "UI",
    "Enrichments",
    "Camera settings",
    "Masks & zones",
    "Motion tuner",
    "Debug",
    "Users",
    "Notifications",
    "Plus",
  ];

  it("makes every deployed surface reachable and deep-links the UI preferences tab", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings?page=ui");
    stubViewsFetch();
    render(<Settings />);

    for (const name of expectedTabs) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("tab", { name: "UI" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("General Settings")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Automatic Live View" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=ui");

    await user.click(screen.getByRole("tab", { name: "Enrichments" }));
    expect(await screen.findByText("Enrichments Settings")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=enrichments");
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Semantic Search" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bird Classification" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Face Recognition" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "License Plate Recognition" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Generated Descriptions" })).toBeInTheDocument();
    expect(screen.getByText("jinav1")).toBeInTheDocument();
    expect(screen.getByText("gpt-4o")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Semantic Search" })).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "Users" }));
    expect(await screen.findByText("User management")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=users");
    expect((await screen.findAllByText("admin")).length).toBeGreaterThan(0);
    expect(screen.getByRole("columnheader", { name: "Username" })).toBeInTheDocument();
    expect(screen.getByText("Set by api.token in the configuration file")).toBeInTheDocument();
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add user|Save/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Notifications" }));
    expect(await screen.findByText("Notification Settings")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=notifications");
    expect(screen.getByRole("switch", { name: "Notifications" })).toBeDisabled();
    expect(screen.getByText("Enabled in configuration")).toBeInTheDocument();
    expect(screen.getByText("Cooldown (seconds)")).toBeInTheDocument();
    expect(screen.getByText(/No devices are registered for notifications/)).toBeInTheDocument();
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Plus" }));
    expect(await screen.findByText("Snapshot configuration")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=plus");
    expect(screen.getByText("Plus service enabled")).toBeInTheDocument();
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
    expect(screen.getByText("Set in the configuration file; Aerie does not validate or store a Plus key here")).toBeInTheDocument();
    expect(screen.getByText("cam0")).toBeInTheDocument();
    expect(screen.getByText("cam1")).toBeInTheDocument();

    // Camera-scoped views keep a camera in the URL and switch with the selector.
    await user.click(screen.getByRole("tab", { name: "Camera settings" }));
    expect(await screen.findByText("Streams")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=camera-settings");
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
    expect(screen.getByText("rtsp://127.0.0.1:8554/cam0")).toBeInTheDocument();
    expect(screen.getByText("1280 × 720")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Enabled" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Enabled" })).toBeDisabled();

    await chooseOption(user, "Camera", "cam1");
    await waitFor(() => expect(window.location.hash).toBe("#/settings?page=camera-settings&camera=cam1"));
    expect(await screen.findByText("rtsp://127.0.0.1:8554/cam1")).toBeInTheDocument();
    expect(screen.getByText("640 × 360")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Enabled" })).not.toBeChecked();
  });

  it("deep-links masks & zones and updates the camera", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings?page=masks-zones&camera=cam0");
    stubViewsFetch();
    render(<Settings />);

    expect(await screen.findByText("driveway")).toBeInTheDocument();
    expect(screen.getByText("person, car")).toBeInTheDocument();
    expect(screen.getByText("yard")).toBeInTheDocument();
    expect(screen.getByText("Any")).toBeInTheDocument();
    expect(screen.getByText("No motion masks are defined for this camera.")).toBeInTheDocument();
    expect(screen.getByText("No object masks are defined for this camera.")).toBeInTheDocument();
    expect(screen.getByText(/The polygon editor and saving mask changes are not supported by the backend yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();

    await chooseOption(user, "Camera", "cam1");
    await waitFor(() => expect(window.location.hash).toBe("#/settings?page=masks-zones&camera=cam1"));
    expect(await screen.findByText("No zones are defined for this camera.")).toBeInTheDocument();
    expect(screen.getByText("Motion Mask 1 · 3 points")).toBeInTheDocument();
    expect(screen.getByText("Object Mask 1 · 3 points")).toBeInTheDocument();
  });

  it("deep-links the motion tuner, debug, and camera settings with ?camera=", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/aerie/#/settings?page=motion-tuner&camera=cam0");
    stubViewsFetch();
    render(<Settings />);

    expect((await screen.findAllByText("Motion tuner")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Threshold")).toBeInTheDocument();
    expect(screen.getByText("Contour area")).toBeInTheDocument();
    expect(screen.getByText("Improve contrast")).toBeInTheDocument();
    expect(screen.getByText("Frame height")).toBeInTheDocument();
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Motion detection" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();

    await chooseOption(user, "Camera", "cam1");
    await waitFor(() => expect(window.location.hash).toBe("#/settings?page=motion-tuner&camera=cam1"));
    expect(await screen.findByText("25")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Debug" }));
    expect(await screen.findByText("This node")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/settings?page=debug&camera=cam1");
    expect(await screen.findByText("0.16.3-aerie")).toBeInTheDocument();
    expect(await screen.findByText("ok · lab")).toBeInTheDocument();
    expect(screen.getByText("cpu1")).toBeInTheDocument();
    expect(screen.getByText("cpu2")).toBeInTheDocument();
    expect(await screen.findByText("car")).toBeInTheDocument();
    expect(screen.getByText(/Live tracked objects are not available/)).toBeInTheDocument();
    expect(screen.getByText("Aerie backend does not support editing this yet")).toBeInTheDocument();
  });

  it("shows a retry when users cannot be read", async () => {
    const user = userEvent.setup();
    let fail = true;
    window.history.replaceState(null, "", "/aerie/#/settings?page=users");
    stubViewsFetch({
      "/api/users": () => {
        if (fail) return jsonResponse({ message: "users are down" }, 500, "Internal Server Error");
        return jsonResponse([{ username: "admin", role: "admin" }]);
      },
    });
    render(<Settings />);

    expect(await screen.findByText("Users cannot be read")).toBeInTheDocument();
    expect(screen.getByText("users are down")).toBeInTheDocument();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByRole("cell", { name: "admin" })).length).toBeGreaterThan(0);
  });
});

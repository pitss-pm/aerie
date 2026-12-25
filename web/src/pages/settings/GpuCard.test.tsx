import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GpuCard from "./GpuCard";
import type { GpuChoice, GpuStatus } from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const choice = (overrides: Partial<GpuChoice> = {}): GpuChoice => ({
  device: "CPU",
  active: false,
  encodes: false,
  ...overrides,
});

const status = (overrides: Partial<GpuStatus> = {}): GpuStatus => ({
  mode: "off",
  checking: false,
  device: "CPU",
  active: false,
  encodes: false,
  own: {},
  choices: {},
  all_cameras: [],
  cameras: [],
  fallbacks: [],
  ...overrides,
});

const nvidia = choice({ device: "NVIDIA (CUDA)", active: true, encodes: true });

type State = { now: GpuStatus; after?: GpuStatus; error?: string; put?: unknown };

function serve(state: State) {
  return stubFetch((url, init) => {
    if (url === "/api/aerie/gpu") return jsonResponse(state.now);
    if (url === "/api/aerie/settings/gpu" && init?.method === "PUT") {
      state.put = JSON.parse(String(init.body));
      if (state.error) return jsonResponse({ message: state.error }, 403, "Forbidden");
      if (state.after) state.now = state.after;
      return jsonResponse({ success: true });
    }
    throw new Error(`unexpected request ${url}`);
  });
}

async function pick(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(screen.getByLabelText(label));
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

const choose = (user: ReturnType<typeof userEvent.setup>, option: string) => pick(user, "Default for all cameras", option);
const chooseCamera = (user: ReturnType<typeof userEvent.setup>, camera: string, option: string) =>
  pick(user, `Decode ${camera} on`, option);

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Graphics card", () => {
  it("shows the CPU when the card is off", async () => {
    serve({ now: status({ all_cameras: ["yard"] }) });
    render(<GpuCard />);
    expect(await screen.findByText("Off (CPU)")).toBeInTheDocument();
    expect(screen.getByText("CPU")).toBeInTheDocument();
    expect(screen.queryByText(/cannot be used/)).not.toBeInTheDocument();
  });

  it("lists a camera that is on the card", async () => {
    serve({
      now: status({
        mode: "nvidia",
        active: true,
        encodes: true,
        device: "NVIDIA (CUDA)",
        choices: { nvidia },
        cameras: ["yard", "door"],
        all_cameras: ["yard", "door"],
      }),
    });
    render(<GpuCard />);
    expect(await screen.findAllByText("NVIDIA (CUDA)")).toHaveLength(2);
    expect(screen.getAllByText("GPU")).toHaveLength(2);
  });

  it("shows a camera as idle until its video is analysed", async () => {
    serve({
      now: status({ mode: "nvidia", choices: { nvidia }, all_cameras: ["yard"] }),
    });
    render(<GpuCard />);
    expect(await screen.findByText("NVIDIA (CUDA), when its video is analysed")).toBeInTheDocument();
    expect(screen.getByText("Idle")).toBeInTheDocument();
  });

  it("explains why the CPU is used when a card was asked for", async () => {
    serve({
      now: status({
        mode: "nvidia",
        choices: { nvidia: choice({ reason: "NVIDIA driver is not visible" }) },
        all_cameras: ["yard"],
      }),
    });
    render(<GpuCard />);
    expect(await screen.findByText("NVIDIA cannot be used: NVIDIA driver is not visible")).toBeInTheDocument();
    expect(screen.getByText("The graphics card cannot be used")).toBeInTheDocument();
  });

  it("shows the card decoding without encoding", async () => {
    serve({
      now: status({
        mode: "nvidia",
        choices: { nvidia: choice({ device: "NVIDIA (CUDA)", active: true, encode_reason: "nvenc is missing" }) },
      }),
    });
    render(<GpuCard />);
    expect(await screen.findByText("NVIDIA (CUDA) decodes but does not encode: nvenc is missing")).toBeInTheDocument();
  });

  it("shows each camera that fell back to the CPU", async () => {
    serve({
      now: status({
        mode: "amd",
        active: true,
        device: "AMD (VAAPI, renderD130)",
        choices: { amd: choice({ device: "AMD (VAAPI, renderD130)", active: true }) },
        all_cameras: ["yard"],
        fallbacks: [{ camera: "yard", reason: "decoding broke" }],
      }),
    });
    render(<GpuCard />);
    const row = (await screen.findByText("yard")).closest("li");
    expect(row).toHaveTextContent("CPU");
    expect(row).toHaveTextContent("decoding broke");
  });

  it("shows what the object detector runs on, and why it is on the CPU", async () => {
    serve({
      now: status({
        detector: { device: "CPU", model: "yolox.onnx", runtime: "ONNX Runtime", reason: "no graphics card build" },
      }),
    });
    render(<GpuCard />);
    expect(await screen.findByText("ONNX Runtime · yolox.onnx")).toBeInTheDocument();
    expect(screen.getByText("Objects are found on the CPU: no graphics card build")).toBeInTheDocument();
  });

  it("shows a detector that is offline", async () => {
    serve({ now: status({ detector: { device: "CPU", model: "yolox.onnx", error: "connection refused" } }) });
    render(<GpuCard />);
    expect(await screen.findByText("connection refused")).toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
  });

  it("names the default in a camera's choices", async () => {
    serve({ now: status({ mode: "nvidia", choices: { nvidia }, all_cameras: ["yard"] }) });
    render(<GpuCard />);
    expect(await screen.findByText("Default: NVIDIA")).toBeInTheDocument();
  });

  it("sends the mode and empty cameras when the default changes", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status({ all_cameras: ["yard"] }),
      after: status({ mode: "nvidia", active: true, encodes: true, device: "NVIDIA (CUDA)", choices: { nvidia }, all_cameras: ["yard"] }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await choose(user, "NVIDIA");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(state.put).toEqual({ mode: "nvidia", cameras: {} });
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();
  });

  it("sends only the camera that changed, with the current mode", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status({ mode: "nvidia", choices: { nvidia }, cameras: ["yard", "door"], all_cameras: ["yard", "door"] }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByLabelText("Decode yard on");

    await chooseCamera(user, "yard", "AMD");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(state.put).toEqual({ mode: "nvidia", cameras: { yard: "amd" } });
  });

  it("sends an empty choice when a camera goes back to the default", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status({
        mode: "nvidia",
        own: { yard: "amd" },
        choices: { nvidia, amd: choice({ device: "AMD (VAAPI, renderD130)", active: true }) },
        all_cameras: ["yard"],
      }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByLabelText("Decode yard on");

    await chooseCamera(user, "yard", "Default: NVIDIA");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(state.put).toEqual({ mode: "nvidia", cameras: { yard: "" } });
  });

  it("warns when the chosen card cannot be used", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status({ all_cameras: ["yard"] }),
      after: status({ mode: "nvidia", choices: { nvidia: choice({ reason: "NVIDIA driver is not visible" }) } }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await choose(user, "NVIDIA");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("Saved, but a graphics card cannot be used, so the CPU does its work.")).toBeInTheDocument();
  });

  it("shows the server's message when saving fails", async () => {
    const user = userEvent.setup();
    serve({ now: status({ all_cameras: ["yard"] }), error: "Set api.token to change settings here." });
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Set api.token to change settings here.")).toBeInTheDocument();
  });

  it("offers Try again when a card is in use and nothing changed", async () => {
    serve({ now: status({ mode: "nvidia", active: true, choices: { nvidia } }) });
    render(<GpuCard />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("waits for the card to be tried before it can be changed", async () => {
    serve({ now: status({ mode: "nvidia", checking: true, all_cameras: ["yard"] }) });
    render(<GpuCard />);
    expect(await screen.findByText("Trying the graphics card")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled());
  });
});

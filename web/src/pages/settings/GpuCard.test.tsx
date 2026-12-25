import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GpuCard from "./GpuCard";
import type { GpuStatus } from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const status = (overrides: Partial<GpuStatus> = {}): GpuStatus => ({
  mode: "off",
  checking: false,
  device: "CPU",
  active: false,
  encodes: false,
  cameras: [],
  fallbacks: [],
  ...overrides,
});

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

async function choose(user: ReturnType<typeof userEvent.setup>, option: string) {
  await user.click(screen.getByLabelText("Decode video on"));
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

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
    serve({ now: status() });
    render(<GpuCard />);
    expect(await screen.findByText("Off (CPU)")).toBeInTheDocument();
    expect(screen.getByText("No graphics card is used")).toBeInTheDocument();
    expect(screen.queryByText(/graphics card cannot be used/)).not.toBeInTheDocument();
  });

  it("shows an active card and how many cameras it analyses", async () => {
    serve({ now: status({ mode: "nvidia", active: true, encodes: true, device: "NVIDIA (CUDA)", cameras: ["yard", "door"] }) });
    render(<GpuCard />);
    expect(await screen.findByText("NVIDIA (CUDA), analysing 2 cameras")).toBeInTheDocument();
    expect(screen.getByText("GPU")).toBeInTheDocument();
  });

  it("uses the singular for one camera", async () => {
    serve({ now: status({ mode: "nvidia", active: true, encodes: true, device: "NVIDIA (CUDA)", cameras: ["yard"] }) });
    render(<GpuCard />);
    expect(await screen.findByText("NVIDIA (CUDA), analysing 1 camera")).toBeInTheDocument();
  });

  it("explains why the CPU is used when a card was asked for", async () => {
    serve({ now: status({ mode: "nvidia", reason: "NVIDIA driver is not visible" }) });
    render(<GpuCard />);
    expect(await screen.findByText("Video is decoded on the CPU: NVIDIA driver is not visible")).toBeInTheDocument();
    expect(screen.getByText("The graphics card cannot be used")).toBeInTheDocument();
  });

  it("shows the card decoding without encoding", async () => {
    serve({ now: status({ mode: "nvidia", active: true, device: "NVIDIA (CUDA)", encode_reason: "nvenc is missing" }) });
    render(<GpuCard />);
    expect(await screen.findByText("The card decodes but does not encode: nvenc is missing")).toBeInTheDocument();
  });

  it("shows each camera that fell back to the CPU", async () => {
    serve({ now: status({ mode: "amd", active: true, device: "AMD (VAAPI, renderD130)", fallbacks: [{ camera: "yard", reason: "decoding broke" }] }) });
    render(<GpuCard />);
    expect(await screen.findByText("yard uses the CPU: decoding broke")).toBeInTheDocument();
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

  it("sends the chosen mode and says it is in use", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status(),
      after: status({ mode: "nvidia", active: true, encodes: true, device: "NVIDIA (CUDA)" }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await choose(user, "NVIDIA");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(state.put).toEqual({ mode: "nvidia" });
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();
  });

  it("warns when the chosen card cannot be used", async () => {
    const user = userEvent.setup();
    const state: State = {
      now: status(),
      after: status({ mode: "nvidia", reason: "NVIDIA driver is not visible" }),
    };
    serve(state);
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await choose(user, "NVIDIA");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("Saved, but the graphics card cannot be used, so the CPU does the work.")).toBeInTheDocument();
  });

  it("shows the server's message when saving fails", async () => {
    const user = userEvent.setup();
    serve({ now: status(), error: "Set api.token to change settings here." });
    render(<GpuCard />);
    await screen.findByText("Off (CPU)");

    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Set api.token to change settings here.")).toBeInTheDocument();
  });

  it("waits for the card to be tried before it can be changed", async () => {
    serve({ now: status({ checking: true }) });
    render(<GpuCard />);
    expect(await screen.findByText("Trying the graphics card…")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled());
  });
});

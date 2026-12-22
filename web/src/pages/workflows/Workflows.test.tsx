// Workflows page: creating a graph, editing nodes in the panel, saving,
// testing and deleting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Workflows from "./Workflows";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

type Saved = {
  id: string;
  name: string;
  enabled: boolean;
  cooldown?: number;
  nodes: Array<{ id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }>;
  edges: Array<{ id: string; source: string; target: string }>;
};

type Call = { url: string; method: string; body?: { workflows: Saved[] } | Record<string, never> };

// stubWorkflows answers the page's API and remembers what was saved.
function stubWorkflows() {
  let saved: Saved[] = [];
  const calls: Call[] = [];
  stubFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (url === "/api/aerie/workflows" && method === "GET") return jsonResponse({ workflows: saved, runs: {} });
    if (url === "/api/aerie/workflows" && method === "PUT") {
      const body = JSON.parse(String(init?.body));
      calls.push({ url, method, body });
      saved = body.workflows;
      return jsonResponse({ success: true });
    }
    if (url === "/api/aerie/discovery" && method === "GET") return jsonResponse({ cameras: ["yard", "door"] });
    if (url.startsWith("/api/aerie/workflows/") && url.endsWith("/run") && method === "POST") {
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return jsonResponse({ success: true });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
  return { calls, saved: () => saved };
}

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(screen.getByLabelText(label));
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

beforeEach(() => {
  stubAntdEnvironment();
  // The canvas measures transforms with DOMMatrixReadOnly, which jsdom lacks.
  if (typeof window.DOMMatrixReadOnly === "undefined") {
    class DOMMatrixReadOnlyStub {
      m22 = 1;
      constructor(_transform?: string) {}
    }
    vi.stubGlobal("DOMMatrixReadOnly", DOMMatrixReadOnlyStub);
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Workflows page", () => {
  it("creates a workflow, edits an event and a say node, and saves the graph", async () => {
    const user = userEvent.setup();
    const api = stubWorkflows();
    render(<Workflows />);

    await user.click(await screen.findByRole("button", { name: /New workflow/ }));
    const name = screen.getByLabelText("Workflow name");
    await user.clear(name);
    await user.type(name, "Front door");

    // An event trigger, narrowed to cars.
    await user.click(screen.getByRole("button", { name: /When an event starts/ }));
    await chooseOption(user, "Label", "car");

    // A say action after it.
    await user.click(screen.getByRole("button", { name: /Speak through a camera/ }));
    await chooseOption(user, "Camera", "yard");
    const text = screen.getByLabelText("Text to say");
    fireEvent.change(text, { target: { value: "Hello {name} at {camera}" } });
    await chooseOption(user, "Voice", "Hindi");

    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === "PUT")).toHaveLength(1));

    const put = api.calls.find((c) => c.method === "PUT")!;
    const list = (put.body as { workflows: Saved[] }).workflows;
    expect(list).toHaveLength(1);
    const w = list[0];
    expect(w.name).toBe("Front door");
    expect(w.enabled).toBe(true);
    expect(w.nodes.map((n) => n.type)).toEqual(["event", "say"]);
    expect(w.nodes[0].data).toEqual({ label: "car" });
    expect(w.nodes[1].data).toMatchObject({ camera: "yard", text: "Hello {name} at {camera}", voice: "hi" });
    expect(w.edges).toEqual([]);
    for (const node of w.nodes) {
      expect(typeof node.position.x).toBe("number");
      expect(typeof node.position.y).toBe("number");
    }
  });

  it("runs the workflow with Test now", async () => {
    const user = userEvent.setup();
    const api = stubWorkflows();
    render(<Workflows />);

    await user.click(await screen.findByRole("button", { name: /New workflow/ }));
    await user.click(screen.getByRole("button", { name: /When an event starts/ }));
    await user.click(screen.getByRole("button", { name: /Test now/ }));

    await waitFor(() => expect(api.calls.filter((c) => c.method === "POST")).toHaveLength(1));
    const id = (api.calls.find((c) => c.method === "PUT")!.body as { workflows: Saved[] }).workflows[0].id;
    const post = api.calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe(`/api/aerie/workflows/${id}/run`);
    expect(post.body).toEqual({});
  });

  it("deletes the current workflow", async () => {
    const user = userEvent.setup();
    const api = stubWorkflows();
    render(<Workflows />);

    await user.click(await screen.findByRole("button", { name: /New workflow/ }));
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(api.calls.filter((c) => c.method === "PUT")).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: "Delete workflow" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(api.calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    const last = api.calls.filter((c) => c.method === "PUT").at(-1)!;
    expect((last.body as { workflows: Saved[] }).workflows).toEqual([]);
    expect(api.saved()).toEqual([]);
  });
});

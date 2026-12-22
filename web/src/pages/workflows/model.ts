// The workflow format of /api/aerie/workflows and the node kinds the canvas
// offers.

export type NodeType = "event" | "person" | "say" | "move" | "webhook" | "wait";

export type NodeData = {
  camera?: string;
  label?: string;
  person?: string;
  text?: string;
  voice?: string;
  direction?: "left" | "right" | "up" | "down";
  seconds?: number;
  url?: string;
};

export type WorkflowNode = { id: string; type: NodeType; position: { x: number; y: number }; data: NodeData };

export type Workflow = {
  id: string;
  name: string;
  enabled: boolean;
  cooldown?: number;
  nodes: WorkflowNode[];
  edges: Array<{ id: string; source: string; target: string }>;
};

export type Run = { at: string; running: boolean; error?: string };

export const kinds: Record<NodeType, { title: string; trigger: boolean; defaults: NodeData }> = {
  event: { title: "When an event starts", trigger: true, defaults: { label: "person" } },
  person: { title: "When a person is matched", trigger: true, defaults: {} },
  say: { title: "Speak through a camera", trigger: false, defaults: { text: "Hello {name}", voice: "en" } },
  move: { title: "Move a camera", trigger: false, defaults: { direction: "left", seconds: 1 } },
  webhook: { title: "Call a webhook", trigger: false, defaults: { url: "" } },
  wait: { title: "Wait", trigger: false, defaults: { seconds: 5 } },
};

// summary says in a line what a node is set to do.
export function summary(type: NodeType, d: NodeData): string {
  const camera = d.camera || (kinds[type].trigger ? "any camera" : "choose a camera");
  switch (type) {
    case "event":
      return `${d.label || "anything"} on ${camera}`;
    case "person":
      return `${d.person || "anyone known"} on ${camera}`;
    case "say":
      return `${camera}: ${d.text || "no text"}`;
    case "move":
      return `${camera}: ${d.direction} for ${d.seconds}s`;
    case "webhook":
      return d.url || "no URL";
    case "wait":
      return `${d.seconds}s`;
  }
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

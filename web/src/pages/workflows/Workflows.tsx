// Workflows: a list of small graphs, a canvas to join triggers to actions and
// a panel for the selected node.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Input, InputNumber, Popconfirm, Select, Switch, Tag, Typography } from "antd";
import { DeleteOutlined, PlayCircleOutlined, PlusOutlined, SaveOutlined } from "@ant-design/icons";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  addEdge,
  EdgeChangeset,
  NodeChangeset,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { request } from "../settings/api";
import { useTheme } from "../../theme";
import { kinds, newId, summary, type NodeData, type NodeType, type Run, type Workflow } from "./model";
import "./workflows.css";

type FlowNode = Node<NodeData, NodeType>;

function Step({ type, data, selected }: NodeProps<FlowNode>) {
  const kind = kinds[type as NodeType];
  return (
    <div className={`wf-node${kind.trigger ? " trigger" : ""}${selected ? " selected" : ""}`}>
      {!kind.trigger && <Handle type="target" position={Position.Left} />}
      <div className="wf-node-title">{kind.title}</div>
      <div className="wf-node-text">{summary(type as NodeType, data)}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { event: Step, person: Step, say: Step, move: Step, webhook: Step, wait: Step };

export default function Workflows() {
  const [list, setList] = useState<Workflow[]>();
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [cameras, setCameras] = useState<string[]>([]);
  const [current, setCurrent] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  // The canvas measures the nodes and needs the sizes handed back.
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const { dark } = useTheme();

  const load = useCallback(async (keepEdits: boolean) => {
    try {
      const data = await request<{ workflows: Workflow[]; runs: Record<string, Run> }>("/api/aerie/workflows");
      setRuns(data.runs ?? {});
      if (!keepEdits) {
        setList(data.workflows ?? []);
        setCurrent((c) => c ?? data.workflows?.[0]?.id);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load(false);
    request<{ cameras?: string[] }>("/api/aerie/discovery")
      .then((d) => setCameras(d.cameras ?? []))
      .catch(() => setCameras([]));
    const timer = window.setInterval(() => void load(true), 5000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const workflow = list?.find((w) => w.id === current);
  const change = (f: (w: Workflow) => Workflow) => {
    setList((l) => l?.map((w) => (w.id === current ? f(w) : w)));
    setDirty(true);
  };

  const nodes: FlowNode[] = useMemo(
    () => (workflow?.nodes ?? []).map((n) => ({ ...n, selected: n.id === selected, measured: sizes[n.id] })),
    [workflow, selected, sizes],
  );
  const node = workflow?.nodes.find((n) => n.id === selected);

  // A workflow keeps only what the server knows about nodes and edges.
  const plainEdges = (edges: Edge[]) => edges.map(({ id, source, target }) => ({ id, source, target }));

  const onNodesChange = (changes: NodeChangeset<FlowNode>) => {
    for (const c of changes) {
      if (c.type === "select") setSelected((s) => (c.selected ? c.id : s === c.id ? undefined : s));
      if (c.type === "dimensions" && c.dimensions) {
        const size = c.dimensions;
        setSizes((all) => ({ ...all, [c.id]: size }));
      }
    }
    // Only moving and removing change the workflow; sizes and selection do not.
    const real = changes.toArray().filter((c) => c.type === "position" || c.type === "remove");
    if (real.length === 0) return;
    change((w) => ({
      ...w,
      nodes: new NodeChangeset<FlowNode>(real)
        .applyTo(w.nodes as FlowNode[])
        .map(({ id, type, position, data }) => ({ id, type: type!, position, data })),
    }));
  };
  const onEdgesChange = (changes: EdgeChangeset<Edge>) => {
    const removed = changes.toArray().filter((c) => c.type === "remove");
    if (removed.length === 0) return;
    change((w) => ({ ...w, edges: plainEdges(new EdgeChangeset<Edge>(removed).applyTo(w.edges)) }));
  };
  const onConnect = (c: Connection) => change((w) => ({ ...w, edges: plainEdges(addEdge({ ...c, id: newId() }, w.edges)) }));

  const add = (type: NodeType) => {
    const id = newId();
    change((w) => ({
      ...w,
      nodes: [...w.nodes, { id, type, position: { x: 40 + w.nodes.length * 60, y: 40 + w.nodes.length * 50 }, data: { ...kinds[type].defaults } }],
    }));
    setSelected(id);
  };
  const set = (data: Partial<NodeData>) =>
    change((w) => ({ ...w, nodes: w.nodes.map((n) => (n.id === selected ? { ...n, data: { ...n.data, ...data } } : n)) }));

  const create = () => {
    const w: Workflow = { id: newId(), name: `Workflow ${(list?.length ?? 0) + 1}`, enabled: true, nodes: [], edges: [] };
    setList((l) => [...(l ?? []), w]);
    setCurrent(w.id);
    setSelected(undefined);
    setDirty(true);
  };

  const save = async (next = list) => {
    setBusy("save");
    setError(undefined);
    try {
      await request("/api/aerie/workflows", "PUT", { workflows: next });
      setDirty(false);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  const remove = async () => {
    const next = (list ?? []).filter((w) => w.id !== current);
    setList(next);
    setCurrent(next[0]?.id);
    setSelected(undefined);
    await save(next);
  };

  const test = async () => {
    if (!workflow || (dirty && !(await save()))) return;
    setBusy("test");
    setError(undefined);
    try {
      await request(`/api/aerie/workflows/${encodeURIComponent(workflow.id)}/run`, "POST", {});
      await load(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const cameraSelect = (any: boolean) => (
    <Select
      aria-label="Camera"
      value={node?.data.camera ?? (any ? "" : undefined)}
      placeholder="Choose a camera"
      onChange={(camera) => set({ camera })}
      options={[...(any ? [{ value: "", label: "Any camera" }] : []), ...cameras.map((c) => ({ value: c, label: c }))]}
    />
  );

  const run = workflow ? runs[workflow.id] : undefined;

  return (
    <div className="wf-page">
      <Typography.Title level={3}>Workflows</Typography.Title>
      {error && <Alert type="error" showIcon title={error} closable={{ onClose: () => setError(undefined) }} />}
      <div className="wf-layout">
        <Card className="wf-list" size="small" title="Workflows">
          {(list ?? []).map((w) => (
            <button
              key={w.id}
              type="button"
              className={`wf-item${w.id === current ? " current" : ""}`}
              onClick={() => {
                setCurrent(w.id);
                setSelected(undefined);
              }}
            >
              <span>{w.name}</span>
              {!w.enabled && <Tag>off</Tag>}
              {runs[w.id]?.error && <Tag color="red">failed</Tag>}
            </button>
          ))}
          <Button block icon={<PlusOutlined />} disabled={!list} onClick={create}>
            New workflow
          </Button>
        </Card>

        <div className="wf-main">
          {workflow ? (
            <>
              <div className="wf-bar">
                <Input aria-label="Workflow name" className="wf-name" value={workflow.name} onChange={(e) => change((w) => ({ ...w, name: e.target.value }))} />
                <span>
                  <Switch size="small" aria-label="Enabled" checked={workflow.enabled} onChange={(enabled) => change((w) => ({ ...w, enabled }))} /> Enabled
                </span>
                <span>
                  Rests{" "}
                  <InputNumber aria-label="Cooldown in seconds" min={1} max={86400} value={workflow.cooldown || 30} onChange={(v) => change((w) => ({ ...w, cooldown: v ?? 30 }))} />{" "}
                  s after firing
                </span>
                <Button type="primary" icon={<SaveOutlined />} loading={busy === "save"} disabled={!dirty} onClick={() => void save()}>
                  Save
                </Button>
                <Button icon={<PlayCircleOutlined />} loading={busy === "test" || run?.running} onClick={() => void test()}>
                  Test now
                </Button>
                <Popconfirm title="Delete this workflow?" okText="Delete" onConfirm={() => void remove()}>
                  <Button danger icon={<DeleteOutlined />} aria-label="Delete workflow" />
                </Popconfirm>
              </div>
              <div className="wf-palette">
                {(Object.keys(kinds) as NodeType[]).map((type) => (
                  <Button key={type} size="small" icon={<PlusOutlined />} type={kinds[type].trigger ? "dashed" : "default"} onClick={() => add(type)}>
                    {kinds[type].title}
                  </Button>
                ))}
              </div>
              <div className={`wf-canvas${dark ? " dark" : ""}`}>
                <ReactFlow<FlowNode, Edge>
                  key={workflow.id}
                  nodes={nodes}
                  edges={workflow.edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  fitView
                  fitViewOptions={{ maxZoom: 1 }}
                >
                  <Background />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
              {run && (
                <div role="status">
                  {run.running ? "Running…" : run.error ? `Last run failed: ${run.error}` : `Last run at ${new Date(run.at).toLocaleTimeString()}`}
                </div>
              )}
            </>
          ) : (
            <Typography.Text type="secondary">{list ? "Create a workflow to begin." : "Loading…"}</Typography.Text>
          )}
        </div>

        {node && (
          <Card className="wf-panel" size="small" title={kinds[node.type].title}>
            {node.type !== "webhook" && node.type !== "wait" && cameraSelect(kinds[node.type].trigger)}
            {node.type === "event" && (
              <Select
                aria-label="Label"
                value={node.data.label ?? ""}
                onChange={(label) => set({ label })}
                options={[
                  { value: "", label: "Anything" },
                  ...["person", "car", "motorcycle", "bicycle", "dog", "cat", "motion", "sound"].map((l) => ({ value: l, label: l })),
                ]}
              />
            )}
            {node.type === "person" && (
              <Input aria-label="Person's name" placeholder="Name (empty: anyone known)" value={node.data.person ?? ""} onChange={(e) => set({ person: e.target.value })} />
            )}
            {node.type === "say" && (
              <>
                <Input.TextArea aria-label="Text to say" value={node.data.text} maxLength={300} autoSize={{ minRows: 3 }} onChange={(e) => set({ text: e.target.value })} />
                <Typography.Text type="secondary">{"{name}, {camera} and {label} are filled in."}</Typography.Text>
                <Select
                  aria-label="Voice"
                  value={node.data.voice || "en"}
                  onChange={(voice) => set({ voice })}
                  options={[
                    { value: "en", label: "English" },
                    { value: "en-us", label: "English (US)" },
                    { value: "hi", label: "Hindi" },
                  ]}
                />
              </>
            )}
            {node.type === "move" && (
              <Select
                aria-label="Direction"
                value={node.data.direction}
                onChange={(direction) => set({ direction })}
                options={["left", "right", "up", "down"].map((d) => ({ value: d, label: d }))}
              />
            )}
            {(node.type === "move" || node.type === "wait") && (
              <InputNumber
                aria-label="Seconds"
                suffix="seconds"
                min={0.5}
                max={node.type === "move" ? 5 : 60}
                step={0.5}
                value={node.data.seconds}
                onChange={(seconds) => set({ seconds: seconds ?? 1 })}
              />
            )}
            {node.type === "webhook" && (
              <>
                <Input aria-label="Webhook URL" placeholder="https://…" value={node.data.url} onChange={(e) => set({ url: e.target.value })} />
                <Typography.Text type="secondary">Sent a POST with the workflow and what set it off, as JSON.</Typography.Text>
              </>
            )}
            <Button
              danger
              icon={<DeleteOutlined />}
              onClick={() => {
                change((w) => ({ ...w, nodes: w.nodes.filter((n) => n.id !== node.id), edges: w.edges.filter((e) => e.source !== node.id && e.target !== node.id) }));
                setSelected(undefined);
              }}
            >
              Remove node
            </Button>
          </Card>
        )}
      </div>
    </div>
  );
}

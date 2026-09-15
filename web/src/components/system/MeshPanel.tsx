// MeshPanel shows the members of the node mesh: identity tags, CPU and memory
// load, upload and traffic totals, links to peers and the active cameras.
import { useState } from "react";
import { Button, Card, Empty, Grid, Progress, Space, Table, Tag, Tooltip, Typography, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import { count, rate, size } from "../../lib/format";
import { formatDuration, formatWhen, known, percent, relativeTime } from "../../lib/system";
import type { MemberLoad, MeshMember, MeshStats } from "../../hooks/useSystemStatus";
import type { MeshLink, Overview, OverviewNode } from "../../hooks/useSystemOverview";
import { DetailBox, Facts, SectionHead } from "./parts";
import type { Fact } from "./parts";

type Mesh = { members: MeshMember[]; stats: MeshStats };
type Row = { member: MeshMember; overview?: OverviewNode };
type Props = { mesh: Mesh; overview?: Overview };

function LinkChips({ links }: { links?: Record<string, MeshLink> | null }) {
  const entries = Object.entries(links ?? {});
  if (entries.length === 0) return <Typography.Text type="secondary">no peers</Typography.Text>;
  return (
    <div className="sys-chips">
      {entries.map(([id, l]) => {
        const parts: string[] = [];
        const rttText = known(l.rtt) ? `${l.rtt.toFixed(1)} ms` : "measuring";
        parts.push(rttText);
        if (known(l.loss) && l.loss > 0) parts.push(`${Math.round(l.loss * 100)}% loss`);
        if (known(l.hops) && l.hops >= 0) parts.push(`${l.hops} ${l.hops === 1 ? "hop" : "hops"}`);
        const weak = (known(l.loss) && l.loss > 0.1) || (known(l.rtt) && l.rtt > 250);
        const lossPct = known(l.loss) ? `${Math.round(l.loss * 100)}%` : "unknown";
        const title = weak
          ? `Weak link to ${id}: ${lossPct} loss, ${rttText} round trip time`
          : `Link to ${id}: round trip time, heartbeat loss and hops`;
        return (
          <Tooltip key={id} title={title}>
            <Tag
              color={weak ? "warning" : undefined}
              aria-label={weak ? `Weak link to ${id}: ${lossPct} loss, ${rttText}` : undefined}
              style={{ marginInlineEnd: 0 }}
            >
              {weak ? "⚠ " : ""}
              {id}
              {parts.length > 0 ? ` · ${parts.join(" · ")}` : ""}
            </Tag>
          </Tooltip>
        );
      })}
    </div>
  );
}

function activeCameras(member: MeshMember, load?: MemberLoad): string[] {
  if (member.active && member.active.length > 0) return member.active;
  return Object.keys(load?.cameras ?? {});
}

function CpuCell({ load, member }: { load?: MemberLoad; member: MeshMember }) {
  const cpu = load?.cpu;
  const own = load?.own;
  return (
    <>
      <div>{known(cpu) ? `${Math.round(cpu)}%` : "–"}</div>
      {(known(own) || known(load?.cores)) && (
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          {known(own) ? `Aerie ${own.toFixed(1)}%` : ""}
          {known(own) && known(load?.cores) ? " · " : ""}
          {known(load?.cores) ? `${load!.cores} cores` : ""}
        </Typography.Text>
      )}
      {!load && member.draining && <Typography.Text type="warning" style={{ fontSize: 11 }}>draining</Typography.Text>}
    </>
  );
}

function MemoryCell({ member, load }: { member: MeshMember; load?: MemberLoad }) {
  const used = load?.mem_used;
  const budget = member.mem_budget;
  if (!known(used)) return <Typography.Text type="secondary">–</Typography.Text>;
  const p = percent(used, budget);
  return (
    <>
      <div>
        {size(used)} <Typography.Text type="secondary">of {size(budget ?? 0)}</Typography.Text>
        {load?.pressure && (
          <Tag color="warning" style={{ marginInlineStart: 6 }}>
            pressure
          </Tag>
        )}
      </div>
      <Progress percent={Number(p.toFixed(1))} showInfo={false} size="small" status={load?.pressure ? "exception" : "normal"} aria-label={`${member.id} memory used`} />
    </>
  );
}

function memberFacts(row: Row): Fact[] {
  const { member: m, overview: o } = row;
  const load = m.load ?? o?.load ?? undefined;
  const lenses = [
    { label: "Address", value: m.addr || o?.addr || "–" },
    { label: "API port", value: m.api_port || m.api_addr || "–" },
    { label: "Weight", value: m.weight ?? o?.weight ?? "–" },
    { label: "Pool version", value: m.pool_version !== undefined ? `v${m.pool_version}` : o?.pool_version !== undefined ? `v${o.pool_version}` : "–" },
    { label: "Max cameras", value: m.max_cameras ?? o?.max_cameras ?? "–" },
    { label: "FFmpeg", value: (m.ffmpeg ?? o?.ffmpeg) ? "available" : "missing" },
    { label: "Up", value: o ? formatDuration(o.up) : "–" },
    { label: "Last seen", value: m.last_seen ? relativeTime(m.last_seen) : o ? `${formatDuration(o.seen)} ago` : "–" },
    { label: "Clients", value: load?.clients !== undefined ? load.clients : "–" },
    { label: "Viewers", value: load?.viewers !== undefined ? load.viewers : "–" },
    { label: "First seen", value: formatWhen(m.first_seen) },
    { label: "Battery", value: (m.battery ?? o?.battery) ? `${(m.battery ?? o?.battery)!.level}%${(m.battery ?? o?.battery)!.charging ? " · charging" : ""}` : "–" },
  ];
  return lenses;
}

function loadFacts(row: Row): Fact[] {
  const { member: m, overview: o } = row;
  const load = m.load ?? o?.load ?? undefined;
  const active = activeCameras(m, load);
  return [
    { label: "Upload rate", value: known(load?.upload) ? rate(load!.upload!) : "–" },
    { label: "Received", value: known(load?.received) ? size(load!.received!) : "–" },
    { label: "Sent", value: known(load?.sent) ? size(load!.sent!) : "–" },
    { label: "Machine CPU", value: known(load?.cpu) ? `${load!.cpu!.toFixed(1)}%` : "not measured" },
    { label: "Aerie CPU", value: known(load?.own) ? `${load!.own!.toFixed(1)}%` : "–" },
    { label: "Memory held", value: known(load?.mem_used) ? size(load!.mem_used!) : "–" },
    {
      label: "System disk",
      value: known(load?.disk_total) && load!.disk_total! > 0 ? `${size(load!.disk_free ?? 0)} free of ${size(load!.disk_total!)}` : "not reported",
    },
    { label: "Active cameras", value: active.length ? active.join(", ") : "none" },
    { label: "Links", value: Object.keys(m.links ?? o?.links ?? {}).length ? Object.keys(m.links ?? o?.links ?? {}).join(", ") : "none" },
    { label: "Heartbeat seen", value: m.last_seen ? formatWhen(m.last_seen) : "–" },
  ];
}

function MemberDetail({ row }: { row: Row }) {
  const { token } = theme.useToken();
  const { member: m } = row;
  const log = m.load?.upload_log ?? row.overview?.load?.upload_log ?? [];
  const labels = m.labels ?? row.overview?.labels ?? [];
  return (
    <div className="sys-detail-grid">
      <DetailBox title="Identity and heartbeat">
        <Facts items={memberFacts(row)} />
        {labels.length > 0 && (
          <div className="sys-chips" style={{ marginTop: 10 }}>
            {labels.map((l) => (
              <Tag key={l}>{l}</Tag>
            ))}
          </div>
        )}
      </DetailBox>
      <DetailBox title="Load and traffic">
        <Facts items={loadFacts(row)} />
      </DetailBox>
      <DetailBox title="Recent uploads from this node">
        {log.length === 0 ? (
          <Typography.Text type="secondary">No recent uploads reported.</Typography.Text>
        ) : (
          <Space direction="vertical" size={6} style={{ width: "100%" }}>
            {log.map((e, i) => (
              <div key={`${e.key}-${i}`} style={{ fontSize: 12 }}>
                <Space size={6} wrap>
                  <Tag color={e.ok ? "success" : "error"}>{e.ok ? "ok" : "failed"}</Tag>
                  <Typography.Text strong>{e.camera}</Typography.Text>
                  <Typography.Text type="secondary">{formatWhen(e.time)}</Typography.Text>
                  <Typography.Text>{size(e.size)}</Typography.Text>
                  <Typography.Text type="secondary">{e.duration.toFixed(2)} s</Typography.Text>
                </Space>
                {!e.ok && e.error && (
                  <div className="sys-error-text" style={{ color: token.colorError }}>
                    {e.error}
                  </div>
                )}
                <div className="sys-mono" style={{ color: token.colorTextTertiary, overflowWrap: "anywhere" }}>
                  {e.key}
                </div>
              </div>
            ))}
          </Space>
        )}
      </DetailBox>
    </div>
  );
}

export default function MeshPanel({ mesh, overview }: Props) {
  const wide = !!Grid.useBreakpoint().md;
  const [expanded, setExpanded] = useState<string>();
  const byId = new Map((overview?.nodes ?? []).map((n) => [n.id, n]));
  const rows: Row[] = [...mesh.members]
    .map((member) => ({ member, overview: byId.get(member.id) }))
    .sort((a, b) => a.member.id.localeCompare(b.member.id));
  const leaderId = rows.find((r) => r.overview?.leader)?.member.id ?? rows[0]?.member.id;
  const settling = overview?.settling;
  const timeout = overview?.failure_timeout ?? 0;

  const toggle = (id: string) => setExpanded((cur) => (cur === id ? undefined : id));

  const columns: ColumnsType<Row> = [
    {
      title: "Node",
      key: "node",
      render: (_, row) => {
        const m = row.member;
        const draining = m.draining || row.overview?.draining;
        return (
          <Space size={[4, 4]} wrap>
            <Typography.Text strong>{m.id}</Typography.Text>
            {m.self && <Tag color="blue">this node</Tag>}
            {m.id === leaderId && <Tag color="gold">leader</Tag>}
            {draining && <Tag color="warning">draining</Tag>}
          </Space>
        );
      },
    },
    {
      title: "Platform",
      key: "platform",
      render: (_, row) => (
        <>
          <div>{row.member.platform || row.overview?.platform || "unknown"}</div>
          {(row.member.battery ?? row.overview?.battery) && (
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              battery {(row.member.battery ?? row.overview?.battery)!.level}%
              {(row.member.battery ?? row.overview?.battery)!.charging ? " · charging" : ""}
            </Typography.Text>
          )}
        </>
      ),
    },
    {
      title: "CPU",
      key: "cpu",
      render: (_, row) => <CpuCell load={row.member.load ?? row.overview?.load ?? undefined} member={row.member} />,
    },
    {
      title: "Memory",
      key: "memory",
      render: (_, row) => <MemoryCell member={row.member} load={row.member.load ?? row.overview?.load ?? undefined} />,
    },
    {
      title: "Upload",
      key: "upload",
      render: (_, row) => {
        const load = row.member.load ?? row.overview?.load ?? undefined;
        const active = activeCameras(row.member, load);
        return (
          <>
            <div>{known(load?.upload) ? rate(load!.upload!) : "–"}</div>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {active.length ? `${active.length} active` : "no active cameras"}
            </Typography.Text>
          </>
        );
      },
    },
    {
      title: "Traffic",
      key: "traffic",
      render: (_, row) => {
        const load = row.member.load ?? row.overview?.load ?? undefined;
        if (!load) return "–";
        return (
          <>
            <div>↓ {known(load.received) ? size(load.received!) : "–"}</div>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              ↑ {known(load.sent) ? size(load.sent!) : "–"} sent
            </Typography.Text>
          </>
        );
      },
    },
    {
      title: "Active cameras",
      key: "cameras",
      render: (_, row) => {
        const active = activeCameras(row.member, row.member.load ?? row.overview?.load ?? undefined);
        if (active.length === 0) return <Typography.Text type="secondary">none</Typography.Text>;
        return (
          <Space size={[4, 4]} wrap>
            {active.map((c) => (
              <Tag key={c}>{c}</Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: "Links",
      key: "links",
      render: (_, row) => <LinkChips links={row.member.links ?? row.overview?.links} />,
    },
    {
      title: "",
      key: "details",
      render: (_, row) => {
        const open = expanded === row.member.id;
        return (
          <Button
            size="small"
            type="link"
            onClick={() => toggle(row.member.id)}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} node details for ${row.member.id}`}
          >
            {open ? "Hide" : "Details"}
          </Button>
        );
      },
    },
  ];

  return (
    <div>
      <SectionHead
        title="Mesh"
        count={count(rows.length, "member")}
        tags={
          <>
            {settling && <Tag color="warning">settling</Tag>}
            {timeout > 0 && <Tag color="processing">failure timeout {formatDuration(timeout)}</Tag>}
          </>
        }
        note={`Heartbeats: ${mesh.stats.sent} sent · ${mesh.stats.received} received · ${mesh.stats.rejected} rejected`}
      />

      {wide ? (
        <Card size="small" styles={{ body: { padding: 0 } }}>
          <Table<Row>
            rowKey={(row) => row.member.id}
            size="small"
            columns={columns}
            dataSource={rows}
            pagination={false}
            scroll={{ x: 1320 }}
            locale={{ emptyText: <Empty description="No data" /> }}
            expandable={{
              expandedRowKeys: expanded ? [expanded] : [],
              onExpand: (_, row) => toggle(row.member.id),
              expandedRowRender: (row) => <MemberDetail row={row} />,
            }}
          />
        </Card>
      ) : rows.length === 0 ? (
        <Card size="small">
          <Empty description="No data" />
        </Card>
      ) : (
        <div className="sys-mobile-cards">
          {rows.map((row) => {
            const m = row.member;
            const load = m.load ?? row.overview?.load ?? undefined;
            const open = expanded === m.id;
            const draining = m.draining || row.overview?.draining;
            const active = activeCameras(m, load);
            return (
              <Card
                key={m.id}
                size="small"
                title={
                  <Space size={[4, 4]} wrap>
                    <Typography.Text strong>{m.id}</Typography.Text>
                    {m.self && <Tag color="blue">this node</Tag>}
                    {m.id === leaderId && <Tag color="gold">leader</Tag>}
                    {draining && <Tag color="warning">draining</Tag>}
                  </Space>
                }
                extra={
                  <Button
                    size="small"
                    type="link"
                    onClick={() => toggle(m.id)}
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} node details for ${m.id}`}
                  >
                    {open ? "Hide" : "Details"}
                  </Button>
                }
              >
                <Facts
                  items={[
                    { label: "Platform", value: m.platform || row.overview?.platform || "unknown" },
                    { label: "CPU", value: known(load?.cpu) ? `${Math.round(load!.cpu!)}% (Aerie ${known(load?.own) ? `${load!.own!.toFixed(1)}%` : "–"})` : known(load?.own) ? `Aerie ${load!.own!.toFixed(1)}%` : "–" },
                    {
                      label: "Memory",
                      value: known(load?.mem_used) ? `${size(load!.mem_used!)} of ${size(m.mem_budget ?? 0)}${load?.pressure ? " · pressure" : ""}` : "–",
                    },
                    { label: "Upload", value: known(load?.upload) ? rate(load!.upload!) : "–" },
                    { label: "Traffic", value: load ? `↓ ${known(load.received) ? size(load.received!) : "–"} · ↑ ${known(load.sent) ? size(load.sent!) : "–"}` : "–" },
                    { label: "Active cameras", value: active.length ? active.join(", ") : "none" },
                  ]}
                />
                <div style={{ marginTop: 10 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 4 }}>
                    Links
                  </Typography.Text>
                  <LinkChips links={m.links ?? row.overview?.links} />
                </div>
                {open && (
                  <div style={{ marginTop: 12 }}>
                    <MemberDetail row={row} />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

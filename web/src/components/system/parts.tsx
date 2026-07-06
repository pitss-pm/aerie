// Small building blocks shared by the System page panels.
import type { ReactNode } from "react";
import { theme, Typography } from "antd";

export type Fact = { label: string; value: ReactNode; wide?: boolean };

// Facts is a compact label/value grid that inherits the page's text colour.
export function Facts({ items }: { items: Fact[] }) {
  return (
    <div className="sys-kv-grid">
      {items.map((f, i) => (
        <div className={`sys-kv${f.wide ? " wide" : ""}`} key={`${f.label}-${i}`}>
          <div className="sys-kv-label">{f.label}</div>
          <div className="sys-kv-value">{f.value}</div>
        </div>
      ))}
    </div>
  );
}

// DetailBox is the softly filled box used inside expanded rows.
export function DetailBox({ title, children }: { title: string; children: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <div
      className="sys-detail-box"
      style={{ background: token.colorFillQuaternary, border: `1px solid ${token.colorBorderSecondary}` }}
    >
      <div className="sys-detail-title" style={{ color: token.colorTextSecondary }}>
        {title}
      </div>
      {children}
    </div>
  );
}

// SectionHead is the heading row of a System section. The title is the plain
// heading text so tests and screen readers can find the section by name.
export function SectionHead({
  title,
  count,
  tags,
  note,
}: {
  title: string;
  count?: ReactNode;
  tags?: ReactNode;
  note?: ReactNode;
}) {
  const { token } = theme.useToken();
  return (
    <div className="sys-section-head">
      <Typography.Title level={4}>{title}</Typography.Title>
      {count !== undefined && <Typography.Text type="secondary">{count}</Typography.Text>}
      {tags}
      {note && (
        <Typography.Text type="secondary" style={{ fontSize: 12, marginLeft: "auto", color: token.colorTextTertiary }}>
          {note}
        </Typography.Text>
      )}
    </div>
  );
}

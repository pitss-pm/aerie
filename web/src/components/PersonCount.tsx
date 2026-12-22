import { UserOutlined } from "@ant-design/icons";

// PersonCount is the chip saying how many people are in view; nothing when
// there are none.
export default function PersonCount({ count, atLeast }: { count?: number; atLeast?: boolean }) {
  if (!count) return null;
  const label = `${atLeast ? "at least " : ""}${count} ${count === 1 ? "person" : "people"} in view`;
  return (
    <span className="cam-chip cam-persons" role="img" aria-label={label} title={label}>
      <UserOutlined aria-hidden="true" /> {count}
      {atLeast && "+"}
    </span>
  );
}

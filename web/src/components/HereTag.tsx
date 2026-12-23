// Marks a camera that this node records.
import { Tag, Tooltip } from "antd";
import { HomeOutlined } from "@ant-design/icons";

export default function HereTag() {
  return (
    <Tooltip title="Recorded here">
      <Tag color="green" role="img" aria-label="Recorded here">
        <HomeOutlined aria-hidden="true" />
      </Tag>
    </Tooltip>
  );
}

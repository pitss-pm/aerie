import { Dropdown } from "antd";
import type { MenuProps } from "antd";
import type { ReactNode } from "react";
import { prettyCameraName, type LiveCamera } from "../lib/live";

type Props = {
  camera: LiveCamera;
  // here means the camera is playable on this node (live/connecting/error).
  here: boolean;
  showStats: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggleStats: () => void;
  onReload: () => void;
  onSnapshot: () => void;
  onExpand: () => void;
  children: ReactNode;
};

// LiveContextMenu is the right-click and "more actions" menu of a camera
// tile. It only offers actions that work with Aerie's API: stream stats,
// reload, snapshot (only on the node that records the camera) and expand.
// Server-side enable/disable and audio items are left out until the backend
// supports them.
export default function LiveContextMenu({
  camera,
  here,
  showStats,
  open,
  onOpenChange,
  onToggleStats,
  onReload,
  onSnapshot,
  onExpand,
  children,
}: Props) {
  const items: MenuProps["items"] = [
    {
      key: "header",
      disabled: true,
      label: <span className="live-menu-name">{prettyCameraName(camera.name)}</span>,
    },
    { type: "divider" },
    ...(here
      ? [
          { key: "stats", label: showStats ? "Hide stream stats" : "Show stream stats" },
          { key: "reload", label: "Reload stream" },
          { key: "snapshot", label: "Snapshot" },
        ]
      : []),
    { key: "expand", label: "Expand" },
  ];

  const onClick: MenuProps["onClick"] = ({ key, domEvent }) => {
    domEvent.stopPropagation();
    onOpenChange(false);
    if (key === "stats") onToggleStats();
    else if (key === "reload") onReload();
    else if (key === "snapshot") onSnapshot();
    else if (key === "expand") onExpand();
  };

  return (
    <Dropdown
      menu={{ items, onClick }}
      trigger={["contextMenu"]}
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="live-context-target">{children}</div>
    </Dropdown>
  );
}

import { Dropdown } from "antd";
import type { MenuProps } from "antd";
import { useState, type ReactNode } from "react";
import { prettyCameraName, type LiveCamera } from "../lib/live";

type MenuActions = {
  camera: LiveCamera;
  // here means the camera is playable on this node (live/connecting/error).
  here: boolean;
  showStats: boolean;
  onToggleStats: () => void;
  onReload: () => void;
  onSnapshot: () => void;
  onExpand: () => void;
};

type Props = MenuActions & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
};

function itemsFor({ camera, here, showStats }: Pick<MenuActions, "camera" | "here" | "showStats">): MenuProps["items"] {
  return [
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
}

function runAction(key: string, { onToggleStats, onReload, onSnapshot, onExpand }: MenuActions) {
  if (key === "stats") onToggleStats();
  else if (key === "reload") onReload();
  else if (key === "snapshot") onSnapshot();
  else if (key === "expand") onExpand();
}

// LiveContextMenu is the right-click menu of a camera tile. It only offers
// actions that work with Aerie's API: stream stats, reload, snapshot (only on
// the node that records the camera) and expand. Server-side enable/disable and
// audio items are left out until the backend supports them.
export default function LiveContextMenu({
  open,
  onOpenChange,
  children,
  ...actions
}: Props) {
  const items = itemsFor(actions);
  const onClick: MenuProps["onClick"] = ({ key, domEvent }) => {
    domEvent.stopPropagation();
    onOpenChange(false);
    runAction(key, actions);
  };

  return (
    <Dropdown
      menu={{ items, onClick }}
      trigger={["contextMenu"]}
      open={open}
      onOpenChange={onOpenChange}
      destroyOnHidden
      rootClassName="live-context-menu"
    >
      <div className="live-context-target">{children}</div>
    </Dropdown>
  );
}

// LiveMoreMenu anchors the same actions menu to the More actions button, so
// it opens beside that button instead of at the bottom edge of the tile.
export function LiveMoreMenu({ children, ...actions }: MenuActions & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const items = itemsFor(actions);
  const onClick: MenuProps["onClick"] = ({ key, domEvent }) => {
    domEvent.stopPropagation();
    setOpen(false);
    runAction(key, actions);
  };

  return (
    <Dropdown
      menu={{ items, onClick }}
      trigger={["click"]}
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      destroyOnHidden
      rootClassName="live-more-menu"
    >
      <span className="live-more-anchor">{children}</span>
    </Dropdown>
  );
}

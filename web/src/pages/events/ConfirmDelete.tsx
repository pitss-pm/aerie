// The styled delete confirmation shared by the table, cards, grid and detail
// drawer: a Popconfirm with Cancel and a danger Delete button instead of the
// browser's native window.confirm.

import type { ReactNode } from "react";
import { Button, Popconfirm } from "antd";
import type { ButtonProps } from "antd";

export const DELETE_TITLE = "Delete this event?";
export const DELETE_DESCRIPTION = "Its recordings stay.";

export default function ConfirmDeleteButton({
  onConfirm,
  children,
  loading,
  disabled,
  size,
  type,
  danger = true,
  icon,
  block,
  ariaLabel,
}: {
  onConfirm: () => void | Promise<void>;
  children: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  size?: ButtonProps["size"];
  type?: ButtonProps["type"];
  danger?: boolean;
  icon?: ReactNode;
  block?: boolean;
  ariaLabel?: string;
}) {
  return (
    <Popconfirm
      title={DELETE_TITLE}
      description={DELETE_DESCRIPTION}
      okText="Delete"
      cancelText="Cancel"
      okButtonProps={{ danger: true }}
      onConfirm={onConfirm}
      disabled={disabled || loading}
    >
      <Button
        size={size}
        type={type}
        danger={danger}
        icon={icon}
        loading={loading}
        disabled={disabled}
        block={block}
        aria-label={ariaLabel}
      >
        {children}
      </Button>
    </Popconfirm>
  );
}

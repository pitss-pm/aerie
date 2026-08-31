// Small building blocks shared by the Settings tabs: labelled rows with a
// helper text and a "why" note, number fields with a unit, feedback alerts
// and the live effect box.

import type { ReactNode } from "react";
import { Alert, InputNumber } from "antd";
import type { Feedback } from "./types";

export function SettingRow({
  id,
  label,
  help,
  why,
  optional,
  children,
}: {
  id?: string;
  label: ReactNode;
  help?: ReactNode;
  why?: ReactNode;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <div className="setting-title">
          {id ? (
            <label htmlFor={id} className="setting-label">
              {label}
            </label>
          ) : (
            <span className="setting-label">{label}</span>
          )}
          {optional && <span className="setting-optional">Optional</span>}
        </div>
        {help && <span className="setting-help">{help}</span>}
        {why && <span className="setting-why">{why}</span>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export function NumberField({
  id,
  value,
  onChange,
  unit,
  min,
  max,
  step = 1,
  width = 120,
  status,
  ariaLabel,
  placeholder,
  disabled,
  inputMode = "numeric",
}: {
  id?: string;
  value: number | null;
  onChange: (value: number | null) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  width?: number;
  status?: "error" | "warning";
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  inputMode?: "numeric" | "decimal";
}) {
  return (
    <span className="setting-unit">
      <InputNumber
        id={id}
        value={value}
        onChange={(v) => onChange(typeof v === "number" ? v : null)}
        aria-valuemin={min}
        aria-valuemax={max}
        inputMode={inputMode}
        step={step}
        controls={false}
        status={status}
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        style={{ width }}
      />
      {unit && <span className="setting-unit-label">{unit}</span>}
    </span>
  );
}

export function FeedbackAlert({ feedback }: { feedback?: Feedback }) {
  if (!feedback) return null;
  const type = feedback.kind === "ok" ? "success" : feedback.kind;
  return (
    <Alert
      className="settings-feedback"
      type={type}
      showIcon
      title={
        <span role="status" aria-live="polite">
          {feedback.text}
        </span>
      }
    />
  );
}

export function EffectBox({ text, deletes }: { text: string; deletes?: boolean }) {
  return (
    <div className={"effect-box" + (deletes ? " deletes" : "")} role="status" aria-live="polite">
      {text}
    </div>
  );
}

export function SectionHint({ children }: { children: ReactNode }) {
  return <p className="setting-hint">{children}</p>;
}

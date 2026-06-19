// Formatting helpers shared by the Settings page. Sizes in the settings API
// use decimal gigabytes (1e9) for storage quotas and binary megabytes for
// memory limits, as the static page did.

export const GB = 1e9;
export const MB = 1 << 20;

export const sizeLabel = (b: number) =>
  b >= 1e12 ? (b / 1e12).toFixed(2) + " TB" : b >= GB ? (b / GB).toFixed(1) + " GB" : Math.round(b / 1e6) + " MB";

export const dayLabel = (t: string | number | Date) => new Date(t).toLocaleDateString(undefined, { dateStyle: "medium" });

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ago rounds a number of seconds to the shortest natural wording.
export const ago = (t: number) =>
  t < 120 ? Math.round(t) + " seconds" : t < 7200 ? Math.round(t / 60) + " minutes" : (t / 3600).toFixed(1) + " hours";

// whole validates an optional whole number: empty is 0, otherwise at least
// min and at most max when given. The label is the field name in the message.
export function whole(value: number | null | undefined, what: string, min: number, max?: number): number {
  if (value === null || value === undefined) return 0;
  const ok = Number.isInteger(value) && value >= min && (max === undefined || value <= max);
  if (!ok) {
    throw new Error(
      max === undefined
        ? `${what} must be a whole number of at least ${min}, or empty`
        : `${what} must be a whole number between ${min} and ${max}`,
    );
  }
  return value;
}

import { describe, expect, it } from "vitest";
import { GB, ago, capitalize, dayLabel, sizeLabel, whole } from "./format";

describe("sizeLabel", () => {
  it("rounds megabytes and switches to gigabytes and terabytes", () => {
    expect(sizeLabel(0)).toBe("0 MB");
    expect(sizeLabel(1_200_000)).toBe("1 MB");
    expect(sizeLabel(300_000_000)).toBe("300 MB");
    expect(sizeLabel(1_200_000_000)).toBe("1.2 GB");
    expect(sizeLabel(GB)).toBe("1.0 GB");
    expect(sizeLabel(1_250_000_000_000)).toBe("1.25 TB");
  });
});

describe("ago", () => {
  it("uses seconds, minutes and hours", () => {
    expect(ago(8.4)).toBe("8 seconds");
    expect(ago(119)).toBe("119 seconds");
    expect(ago(120)).toBe("2 minutes");
    expect(ago(300)).toBe("5 minutes");
    expect(ago(7200)).toBe("2.0 hours");
  });
});

describe("capitalize and dayLabel", () => {
  it("capitalizes the first letter and formats a date", () => {
    expect(capitalize("no video")).toBe("No video");
    expect(capitalize("")).toBe("");
    expect(dayLabel("2026-12-10T00:00:00Z")).toMatch(/2026/);
  });
});

describe("whole", () => {
  it("turns empty into zero and accepts whole numbers at or above the minimum", () => {
    expect(whole(null, "Days", 1)).toBe(0);
    expect(whole(undefined, "Days", 1)).toBe(0);
    expect(whole(14, "Days", 1)).toBe(14);
    expect(whole(256, "Size", 1, 256)).toBe(256);
  });

  it("rejects fractions, values below the minimum and values above the maximum", () => {
    expect(() => whole(1.5, "Days", 1)).toThrow("Days must be a whole number of at least 1, or empty");
    expect(() => whole(0, "Days", 1)).toThrow("Days must be a whole number of at least 1, or empty");
    expect(() => whole(3, "Wait", 5, 3600)).toThrow("Wait must be a whole number between 5 and 3600");
    expect(() => whole(3601, "Wait", 5, 3600)).toThrow("Wait must be a whole number between 5 and 3600");
  });
});

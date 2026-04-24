import { describe, expect, it } from "vitest";
import { clock, count, rate, size } from "./format";

describe("size", () => {
  it("shows kilobytes below a megabyte", () => {
    expect(size(0)).toBe("0 KB");
    expect(size(1)).toBe("0 KB");
    expect(size(999)).toBe("1 KB");
    expect(size(1000)).toBe("1 KB");
    expect(size(999_999)).toBe("1000 KB");
  });

  it("switches to megabytes, gigabytes and terabytes at their boundaries", () => {
    expect(size(1_000_000)).toBe("1.0 MB");
    expect(size(1_000_000_000 - 1)).toBe("1000.0 MB");
    expect(size(1_000_000_000)).toBe("1.0 GB");
    expect(size(1_000_000_000_000 - 1)).toBe("1000.0 GB");
    expect(size(1_000_000_000_000)).toBe("1.00 TB");
    expect(size(2_500_000_000_000)).toBe("2.50 TB");
  });
});

describe("rate", () => {
  it("shows kilobytes per second below a megabyte", () => {
    expect(rate(0)).toBe("0 KB/s");
    expect(rate(999)).toBe("1 KB/s");
    expect(rate(999_999)).toBe("1000 KB/s");
  });

  it("switches to megabytes per second at a megabyte", () => {
    expect(rate(1_000_000)).toBe("1.0 MB/s");
    expect(rate(1_500_000)).toBe("1.5 MB/s");
  });
});

describe("clock", () => {
  it("reads unix seconds as a local date and time", () => {
    expect(clock(0)).toBe(new Date(0).toLocaleString());
    expect(clock(1_700_000_000)).toBe(new Date(1_700_000_000_000).toLocaleString());
  });

  it("keeps a second of resolution", () => {
    expect(clock(1_700_000_000)).not.toBe(clock(1_700_000_001));
  });
});

describe("count", () => {
  it("uses the singular for one and the plural otherwise", () => {
    expect(count(0, "event")).toBe("0 events");
    expect(count(1, "event")).toBe("1 event");
    expect(count(2, "event")).toBe("2 events");
    expect(count(1, "recording")).toBe("1 recording");
    expect(count(12, "segment")).toBe("12 segments");
  });
});

import { describe, expect, it } from "vitest";
import { join, toPcm8k } from "./voice";

describe("toPcm8k", () => {
  it("averages the samples that fall into one 8 kHz sample", () => {
    const samples = new Float32Array([0.5, -0.5, 0.25, 0.75]);
    expect(Array.from(toPcm8k(samples, 16000))).toEqual([0, Math.trunc(0.5 * 0x7fff)]);
  });

  it("leaves 8 kHz samples as they are", () => {
    const samples = new Float32Array([0, 1, -1]);
    expect(Array.from(toPcm8k(samples, 8000))).toEqual([0, 0x7fff, -0x8000]);
  });

  it("clamps loud samples to the 16-bit range", () => {
    const samples = new Float32Array([2, -2]);
    expect(Array.from(toPcm8k(samples, 8000))).toEqual([0x7fff, -0x8000]);
  });

  it("keeps only whole samples when the rate is not a multiple", () => {
    // 11 samples at 48 kHz are one whole 8 kHz sample (step 6), with 5 left over.
    const samples = new Float32Array(11).fill(1);
    const out = toPcm8k(samples, 48000);
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(0x7fff);
  });
});

describe("join", () => {
  it("joins chunks in order", () => {
    const joined = join([new Int16Array([1, 2]), new Int16Array([]), new Int16Array([3, -4])]);
    expect(Array.from(joined)).toEqual([1, 2, 3, -4]);
  });

  it("returns an empty array for no chunks", () => {
    expect(join([])).toHaveLength(0);
  });
});

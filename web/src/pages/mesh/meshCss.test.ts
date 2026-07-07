import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(`${process.cwd()}/src/pages/mesh/mesh.css`, "utf8");

// The Mesh palette keeps CPU and storage bars blue and memory teal, like the
// static page, in both themes.
describe("mesh palette", () => {
  const block = (selector: string) => {
    const start = css.indexOf(selector);
    if (start < 0) throw new Error(`missing ${selector}`);
    return css.slice(start, css.indexOf("}", start));
  };
  const variable = (text: string, name: string) => text.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  const light = block(".mesh-page {");
  const dark = block(':root[data-theme="dark"] .mesh-page {');

  it("uses distinct blue CPU/storage bars and teal memory bars in both themes", () => {
    expect(variable(light, "--m-accent-bar")).toBe("#257de0");
    expect(variable(light, "--m-link")).toBe("#00a888");
    expect(variable(dark, "--m-accent-bar")).toBe("#338ced");
    expect(variable(dark, "--m-link")).toBe("#2dd4bf");
    expect(variable(dark, "--m-accent-bar")).not.toBe(variable(dark, "--m-link"));
  });

  it("wires the bar and swatch rules to the right colour variables", () => {
    expect(css).toMatch(/\.mesh-cpu-bar\s*\{[^}]*fill:\s*var\(--m-accent-bar\)/);
    expect(css).toMatch(/\.mesh-storage-bar\s*\{[^}]*fill:\s*var\(--m-accent-bar\)/);
    expect(css).toMatch(/\.mesh-mem-bar\s*\{[^}]*fill:\s*var\(--m-link\)/);
    expect(css).not.toMatch(/\.mesh-mem-bar\s*\{[^}]*var\(--m-accent-bar\)/);
  });
});

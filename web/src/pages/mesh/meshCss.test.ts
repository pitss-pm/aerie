import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveAccent } from "../../test/accents";

const css = resolveAccent(readFileSync(`${process.cwd()}/src/pages/mesh/mesh.css`, "utf8"));

// WCAG relative luminance and contrast for hex colours (#rrggbb).
function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// The Mesh palette keeps CPU and storage bars blue and memory teal in both
// themes.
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

  it("keeps state tags, ✓ None and muted text at WCAG AA contrast in both themes", () => {
    const tokens = (text: string) => ({
      dim: variable(text, "--m-dim")!,
      ok: variable(text, "--m-ok")!,
      bad: variable(text, "--m-bad")!,
      tagOkFg: variable(text, "--m-tag-ok-fg")!,
      tagOkBg: variable(text, "--m-tag-ok-bg")!,
      tagWarnFg: variable(text, "--m-tag-warn-fg")!,
      tagWarnBg: variable(text, "--m-tag-warn-bg")!,
      tagBadFg: variable(text, "--m-tag-bad-fg")!,
      tagBadBg: variable(text, "--m-tag-bad-bg")!,
      tagGoldFg: variable(text, "--m-tag-gold-fg")!,
      tagGoldBg: variable(text, "--m-tag-gold-bg")!,
      tagBlueFg: variable(text, "--m-tag-blue-fg")!,
      tagBlueBg: variable(text, "--m-tag-blue-bg")!,
      tagPlainFg: variable(text, "--m-tag-plain-fg")!,
      tagPlainBg: variable(text, "--m-tag-plain-bg")!,
    });

    for (const [theme, text, card, page] of [
      ["light", light, "#ffffff", "#f4f6f9"],
      ["dark", dark, "#111a2b", "#0b1220"],
    ] as const) {
      const t = tokens(text);
      for (const [name, fg, bg] of [
        ["--m-dim on card", t.dim, card],
        ["--m-dim on page", t.dim, page],
        ["--m-ok on card", t.ok, card],
        ["--m-bad on card", t.bad, card],
        ["success tag", t.tagOkFg, t.tagOkBg],
        ["warning tag", t.tagWarnFg, t.tagWarnBg],
        ["error tag", t.tagBadFg, t.tagBadBg],
        ["gold tag", t.tagGoldFg, t.tagGoldBg],
        ["blue tag", t.tagBlueFg, t.tagBlueBg],
        ["plain tag", t.tagPlainFg, t.tagPlainBg],
      ] as const) {
        expect(contrast(fg, bg), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }

    // The rules wire those tokens to the rendered tags and secondary text.
    expect(css).toMatch(/\.mesh-page \.ant-typography\.ant-typography-secondary\s*\{[^}]*color:\s*var\(--m-dim\)/);
    for (const kind of ["success", "warning", "error"]) {
      expect(css).toMatch(new RegExp(`\\.mesh-page \\.ant-tag\\.ant-tag-${kind}\\.ant-tag-filled[^{]*\\{[^}]*color:\\s*var\\(--m-tag-`));
    }
    expect(css).toMatch(/\.mesh-page \.ant-tag\.ant-tag-gold\.ant-tag-filled[^{]*\{[^}]*color:\s*var\(--m-tag-gold-fg\)/);
    expect(css).toMatch(/\.mesh-page \.ant-tag\.ant-tag-blue\.ant-tag-filled[^{]*\{[^}]*color:\s*var\(--m-tag-blue-fg\)/);
  });

  it("lets vertical swipes pass through sparkline charts", () => {
    expect(css).toMatch(/\.mesh-chart svg\s*\{[^}]*touch-action:\s*pan-y/);
    expect(css).not.toMatch(/\.mesh-chart svg\s*\{[^}]*touch-action:\s*none/);
  });
});

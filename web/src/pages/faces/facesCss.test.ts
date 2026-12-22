import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveAccent } from "../../test/accents";

const css = resolveAccent(readFileSync(`${process.cwd()}/src/pages/faces/faces.css`, "utf8"));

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
function block(marker: string): string {
  const start = css.indexOf(marker);
  if (start < 0) throw new Error(`missing ${marker}`);
  return css.slice(start, css.indexOf("}", start));
}
const variable = (text: string, name: string) => text.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? "";

describe("faces page palette and contrast", () => {
  const light = block(".faces-page,\n.faces-modal {");
  const dark = block(':root[data-theme="dark"] .faces-page,\n:root[data-theme="dark"] .faces-modal {');
  const keys = [
    "card",
    "panel",
    "page",
    "ink",
    "dim",
    "accentStrong",
    "accentSoft",
    "okFg",
    "okBg",
    "liveFg",
    "liveBg",
    "unknownFg",
    "unknownBg",
    "badFg",
    "badBg",
    "heroA",
    "heroB",
    "heroC",
    "thumbFg",
    "thumbBg",
    "focus",
    "badgeBg",
    "badgeFg",
  ];
  const tokens = (text: string) => {
    const t: Record<string, string> = {};
    for (const key of keys) {
      const cssName = key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
      t[key] = variable(text, `--f-${cssName}`);
    }
    return t;
  };

  it("defines hex tokens for both themes", () => {
    for (const text of [light, dark]) {
      const t = tokens(text);
      for (const [name, value] of Object.entries(t)) {
        expect(value, name).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
    expect(tokens(light).card).not.toBe(tokens(dark).card);
    expect(tokens(light).focus).not.toBe(tokens(dark).focus);
  });

  it("keeps body, dim and accent text at WCAG AA 4.5:1 in both themes", () => {
    for (const [theme, text] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const t = tokens(text);
      for (const [bgName, bg] of [
        ["card", t.card],
        ["panel", t.panel],
        ["page", t.page],
        ["hero start", t.heroA],
        ["hero mid", t.heroB],
        ["hero end", t.heroC],
      ] as const) {
        expect(contrast(t.ink, bg), `${theme} ink on ${bgName}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.dim, bg), `${theme} dim on ${bgName}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t.accentStrong, t.card), `${theme} accent on card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.accentStrong, t.accentSoft), `${theme} accent on soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink, t.accentSoft), `${theme} ink on soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.dim, t.accentSoft), `${theme} dim on soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.thumbFg, t.thumbBg), `${theme} thumb fallback`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps badges, alerts and live overlay text readable in both themes", () => {
    for (const [theme, text] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const t = tokens(text);
      expect(contrast(t.okFg, t.okBg), `${theme} known badge`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.unknownFg, t.unknownBg), `${theme} unknown badge`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.liveFg, t.liveBg), `${theme} live chip`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.badFg, t.badBg), `${theme} error`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.badgeFg, t.badgeBg), `${theme} live now badge`).toBeGreaterThanOrEqual(4.5);
    }
    // Primary buttons use the approved teal pair.
    expect(css).toMatch(/\.faces-page \.ant-btn-primary,\s*\.faces-modal \.ant-btn-primary\s*\{[^}]*background:\s*#0f766e[^}]*color:\s*#ffffff/s);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.faces-page \.ant-btn-primary,\s*:root\[data-theme="dark"\] \.faces-modal \.ant-btn-primary\s*\{[^}]*background:\s*#2dd4bf[^}]*color:\s*#042f2e/s);
    expect(contrast("#ffffff", "#0f766e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#042f2e", "#2dd4bf")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("faces page responsive and motion rules", () => {
  it("stacks cards, live tiles and recordings on small screens without overflow", () => {
    expect(css).toMatch(/\.faces-page\s*\{[^}]*min-width:\s*0/s);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.faces-grid,\s*\.faces-live-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.faces-recording-card\s*\{[^}]*flex-direction:\s*column/s);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.faces-toolbar-actions\s*\{[^}]*width:\s*100%/s);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.faces-hero,\s*\.faces-person-hero\s*\{[^}]*padding:\s*16px/s);
    expect(css).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it("gives links, buttons and inputs visible keyboard focus rings", () => {
    expect(css).toMatch(/\.faces-page \.ant-btn:focus-visible,\s*\.faces-modal \.ant-btn:focus-visible,\s*\.faces-page a:focus-visible,[\s\S]*?outline:\s*2px solid var\(--f-focus\)/);
    expect(css).toMatch(/\.faces-card-main:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--f-focus\)/s);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation:\s*none !important/);
  });
});

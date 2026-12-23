import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveAccent } from "../../test/accents";

const css = resolveAccent(readFileSync(`${process.cwd()}/src/pages/detection/detection.css`, "utf8"));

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

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`missing ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}
const variable = (text: string, name: string) => text.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? "";

describe("detection page palette and contrast", () => {
  const light = block(".detection-page {");
  const dark = block(':root[data-theme="dark"] .detection-page {');
  const tokens = (text: string) => ({
    ink: variable(text, "--d-ink"),
    dim: variable(text, "--d-dim"),
    card: variable(text, "--d-card"),
    panel: variable(text, "--d-panel"),
    page: variable(text, "--d-page"),
    heroA: variable(text, "--d-hero-a"),
    heroB: variable(text, "--d-hero-b"),
    heroC: variable(text, "--d-hero-c"),
    accentStrong: variable(text, "--d-accent-strong"),
    accentSoft: variable(text, "--d-accent-soft"),
    onFg: variable(text, "--d-on-fg"),
    onBg: variable(text, "--d-on-bg"),
    offFg: variable(text, "--d-off-fg"),
    offBg: variable(text, "--d-off-bg"),
    liveFg: variable(text, "--d-live-fg"),
    liveBg: variable(text, "--d-live-bg"),
    warnFg: variable(text, "--d-warn-fg"),
    warnBg: variable(text, "--d-warn-bg"),
    badFg: variable(text, "--d-bad-fg"),
    badBg: variable(text, "--d-bad-bg"),
    okFg: variable(text, "--d-ok-fg"),
    okBg: variable(text, "--d-ok-bg"),
    infoFg: variable(text, "--d-info-fg"),
    infoBg: variable(text, "--d-info-bg"),
    tealFg: variable(text, "--d-tone-teal-fg"),
    tealBg: variable(text, "--d-tone-teal-bg"),
    blueFg: variable(text, "--d-tone-blue-fg"),
    blueBg: variable(text, "--d-tone-blue-bg"),
    greenFg: variable(text, "--d-tone-green-fg"),
    greenBg: variable(text, "--d-tone-green-bg"),
    amberFg: variable(text, "--d-tone-amber-fg"),
    amberBg: variable(text, "--d-tone-amber-bg"),
  });

  it("defines all palette tokens in hex for both themes", () => {
    for (const text of [light, dark]) {
      const t = tokens(text);
      for (const [name, value] of Object.entries(t)) {
        expect(value, name).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
    expect(tokens(light).card).not.toBe(tokens(dark).card);
    expect(tokens(light).page).not.toBe(tokens(dark).page);
  });

  it("keeps body, dim, hero and accent text at WCAG AA 4.5:1 in both themes", () => {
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
      expect(contrast(t.dim, t.accentSoft), `${theme} dim on soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink, t.accentSoft), `${theme} ink on soft`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps chips, warning/error/success/info alerts and tone icons at WCAG AA", () => {
    for (const [theme, text] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const t = tokens(text);
      for (const [name, fg, bg] of [
        ["chip on", t.onFg, t.onBg],
        ["chip off", t.offFg, t.offBg],
        ["chip live", t.liveFg, t.liveBg],
        ["warning alert", t.warnFg, t.warnBg],
        ["error alert", t.badFg, t.badBg],
        ["success alert", t.okFg, t.okBg],
        ["info alert", t.infoFg, t.infoBg],
        ["tile teal", t.tealFg, t.tealBg],
        ["tile blue", t.blueFg, t.blueBg],
        ["tile green", t.greenFg, t.greenBg],
        ["tile amber", t.amberFg, t.amberBg],
      ] as const) {
        expect(contrast(fg, bg), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps the primary button and Settings link readable in both themes", () => {
    expect(css).toMatch(/\.detection-page \.ant-btn-primary\s*\{[^}]*background:\s*#0f766e[^}]*color:\s*#ffffff/s);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.detection-page \.ant-btn-primary\s*\{[^}]*background:\s*#2dd4bf[^}]*color:\s*#042f2e/s);
    expect(contrast("#ffffff", "#0f766e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#042f2e", "#2dd4bf")).toBeGreaterThanOrEqual(4.5);
    expect(css).toMatch(/\.settings-detection-open\s*\{[^}]*background:\s*#0f766e[^}]*color:\s*#ffffff/s);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.settings-detection-open\s*\{[^}]*background:\s*#2dd4bf[^}]*color:\s*#042f2e/s);
    expect(contrast("#ffffff", "#0f766e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#042f2e", "#2dd4bf")).toBeGreaterThanOrEqual(4.5);
  });

  it("wires the alert and chip rules to the palette variables", () => {
    for (const kind of ["warning", "error", "success", "info"]) {
      const rule = new RegExp(`\\.detection-page \\.ant-alert\\.ant-alert-${kind}\\s*\\{[^}]*background:\\s*var\\(--d-`);
      expect(css).toMatch(rule);
    }
    expect(css).toMatch(/\.detection-chip\.is-on\s*\{[^}]*color:\s*var\(--d-on-fg\)[^}]*background:\s*var\(--d-on-bg\)/s);
    expect(css).toMatch(/\.detection-chip\.is-off\s*\{[^}]*color:\s*var\(--d-off-fg\)[^}]*background:\s*var\(--d-off-bg\)/s);
    expect(css).toMatch(/\.detection-status-pill\.is-on\s*\{[^}]*color:\s*var\(--d-on-fg\)/s);
    expect(css).toMatch(/\.detection-status-pill\.is-off\s*\{[^}]*color:\s*var\(--d-warn-fg\)/s);
  });
});

describe("detection page motion, focus and responsiveness", () => {
  it("gives switches, buttons and links visible keyboard focus rings", () => {
    const light = block(".detection-page {");
    const dark = block(':root[data-theme="dark"] .detection-page {');
    expect(css).toMatch(/\.detection-page \.ant-btn:focus-visible,\s*\.detection-page \.ant-switch:focus-visible,\s*\.detection-page a:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--d-focus\)/s);
    expect(css).toMatch(/\.settings-detection-open:focus-visible\s*\{[^}]*outline:\s*2px solid #0f766e/s);
    expect(variable(light, "--d-focus")).toBe("#0f766e");
    expect(variable(dark, "--d-focus")).toBe("#5eead4");
  });

  it("animates the pipeline, radar sweep and pulse only when motion is allowed", () => {
    expect(css).toMatch(/@keyframes detection-flow/);
    expect(css).toMatch(/@keyframes detection-sweep/);
    expect(css).toMatch(/@keyframes detection-pulse/);
    expect(css).toMatch(/\.detection-pipe-link\.is-flowing\s*\{[^}]*animation:\s*detection-flow/s);
    expect(css).toMatch(/\.detection-hero\.is-active \.detection-scan\s*\{[^}]*animation:\s*detection-sweep/s);
    const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduce).toMatch(/\.detection-page \*[\s\S]*animation:\s*none !important/);
    expect(reduce).toMatch(/\.detection-scan\s*\{[^}]*display:\s*none/s);
  });

  it("styles disabled/locked controls without hiding them and keeps fieldsets reset", () => {
    expect(css).toMatch(/\.detection-card\.is-off,\s*\.detection-card\.is-disabled\s*\{[^}]*border-style:\s*dashed/s);
    expect(css).toMatch(/\.detection-fieldset\s*\{[^}]*border:\s*0/s);
    expect(css).toMatch(/\.detection-fieldset:disabled \.detection-section\s*\{[^}]*background:\s*var\(--d-panel\)/s);
    expect(css).toMatch(/\.detection-fieldset:disabled \.detection-type-icon\s*\{[^}]*color:\s*var\(--d-dim\)/s);
  });

  it("styles the sensitivity presets, cards, sliders and inputs from the palette", () => {
    expect(css).toMatch(/\.detection-section-chip\s*\{[^}]*color:\s*var\(--d-dim\)/s);
    expect(css).toMatch(/\.detection-sensitivity-chip\.is-custom\s*\{[^}]*color:\s*var\(--d-live-fg\)[^}]*background:\s*var\(--d-live-bg\)/s);
    expect(css).toMatch(/\.detection-sensitivity-presets\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
    expect(css).toMatch(/\.detection-page \.detection-preset-btn\s*\{[^}]*color:\s*var\(--d-ink\)/s);
    expect(css).toMatch(/\.detection-page \.detection-preset-btn\.is-active\s*\{[^}]*color:\s*var\(--d-accent-strong\)[^}]*background:\s*var\(--d-accent-soft\)/s);
    expect(css).toMatch(/\.detection-fieldset:disabled \.detection-preset-btn,\s*\.detection-page \.detection-preset-btn:disabled\s*\{[^}]*border-style:\s*dashed/s);
    expect(css).toMatch(/\.detection-sensitivity-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
    expect(css).toMatch(/\.detection-sensitivity-label\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.detection-sensitivity-help\s*\{[^}]*color:\s*var\(--d-dim\)/s);
    expect(css).toMatch(/\.detection-page \.detection-sensitivity-input\s*\{[^}]*color:\s*var\(--d-ink\)/s);
    expect(css).toMatch(/\.detection-page \.detection-sensitivity-slider \.ant-slider-track\s*\{[^}]*background:\s*linear-gradient\(90deg,\s*var\(--d-accent-strong\),\s*var\(--d-accent\)\)/s);
    expect(css).toMatch(/\.detection-page \.detection-sensitivity-slider \.ant-slider-handle::after\s*\{[^}]*box-shadow:\s*0 0 0 2px var\(--d-accent-strong\)/s);
    expect(css).toMatch(/\.detection-page \.detection-preset-btn:focus-visible,\s*\.detection-page \.detection-sensitivity-input:focus-visible,\s*\.detection-page \.detection-sensitivity-slider \.ant-slider-handle:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--d-focus\)/s);
    expect(css).toMatch(/\.detection-fieldset:disabled \.detection-section\s*\{[^}]*background:\s*var\(--d-panel\)/s);
  });

  it("stacks the dashboard, pipeline and cards at tablet and phone widths without overflow", () => {
    expect(css).toMatch(/\.detection-page\s*\{[^}]*min-width:\s*0/s);
    expect(css).toMatch(/@media \(max-width: 1100px\)[\s\S]*\.detection-dashboard\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 860px\)[\s\S]*\.detection-pipeline\s*\{[^}]*flex-direction:\s*column/);
    expect(css).toMatch(/@media \(max-width: 860px\)[\s\S]*\.detection-sensitivity-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.detection-type-grid,\s*\.detection-camera-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.detection-sensitivity-presets\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.detection-hero\s*\{[^}]*padding:\s*16px/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.detection-pipe-detail\s*\{[^}]*flex-basis:\s*100%/);
    expect(css).toMatch(/@media \(max-width: 420px\)[\s\S]*\.detection-sensitivity-controls\s*\{[^}]*flex-direction:\s*column/);
    expect(css).toMatch(/@media \(max-width: 420px\)[\s\S]*\.detection-page \.detection-sensitivity-input\s*\{[^}]*width:\s*100%/);
    // Long words and camera names may wrap instead of pushing cards wide.
    expect(css).toMatch(/\.detection-type-title\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.detection-camera-name\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    expect(css).toMatch(/\.detection-tile-label\s*\{[^}]*overflow-wrap:\s*anywhere/s);
  });
});

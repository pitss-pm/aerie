import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCENTS, themeTokens, type Accent } from "./theme";
import { accentVars, resolveAccent } from "./test/accents";

const read = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");
const faces = read("src/pages/faces/faces.css");
const detection = read("src/pages/detection/detection.css");
const indexHtml = read("index.html");
const loginHtml = read("login.html");

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`not a hex colour: ${hex}`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function token(css: string, selector: string, name: string): string {
  const start = css.indexOf(selector);
  const block = css.slice(start, css.indexOf("}", start));
  return block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? "";
}

describe.each(Object.keys(ACCENTS) as Accent[])("the %s accent", (accent) => {
  const vars = accentVars(accent);
  const shade = (name: string) => vars[`--accent-${name}`];

  it("has the same shades in theme.tsx, accents.css and the sign-in page", () => {
    const { c400, c700, c800, c900 } = ACCENTS[accent];
    expect([c400, c700, c800, c900]).toEqual([shade("400"), shade("700"), shade("800"), shade("900")]);
    expect(themeTokens(false, accent).colorPrimary).toBe(c700);
    for (const name of ["400", "500", "700"]) {
      const rgb = [1, 3, 5].map((i) => parseInt(shade(name).slice(i, i + 2), 16)).join(" ");
      expect(vars[`--accent-${name}-rgb`]).toBe(rgb);
    }
    if (accent !== "teal") {
      expect(loginHtml).toContain(`:root[data-accent="${accent}"] { --accent: ${c700}; --accent-hover: ${c800}; --bright: ${c400}; }`);
      for (const html of [indexHtml, loginHtml]) expect(html).toMatch(new RegExp(`\\|?${accent}\\b`));
    }
  });

  it("keeps filled controls and accent text at WCAG AA in both themes", () => {
    for (const fill of ["700", "800"]) {
      expect(contrast("#ffffff", shade(fill)), `white on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ["#ffffff", "#f4f6f9"]) {
      expect(contrast(shade("700"), bg), `700 on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const bright of ["300", "400"]) {
      expect(contrast(shade("950"), shade(bright)), `950 on ${bright}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(shade(bright), "#111a2b"), `${bright} on a dark card`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(shade("200"), "#0b1220"), "dark brand text").toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["faces light", faces, ".faces-page,\n.faces-modal {", "f"],
    ["faces dark", faces, ':root[data-theme="dark"] .faces-page,', "f"],
    ["detection light", detection, ".detection-page {", "d"],
    ["detection dark", detection, ':root[data-theme="dark"] .detection-page {', "d"],
  ])("keeps text readable on the tinted surfaces: %s", (_, css, selector, p) => {
    const resolved = resolveAccent(css, accent);
    const get = (name: string) => token(resolved, selector, `--${p}-${name}`);
    for (const bg of ["accent-soft", "hero-a", "hero-b", "hero-c"]) {
      expect(contrast(get("ink"), get(bg)), `ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(get("dim"), get(bg)), `dim on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(get("accent-strong"), get("accent-soft")), "accent on soft").toBeGreaterThanOrEqual(4.5);
  });
});

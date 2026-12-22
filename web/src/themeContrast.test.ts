import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { themeTokens } from "./theme";
import { resolveAccent } from "./test/accents";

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

const styles = resolveAccent(readFileSync(`${process.cwd()}/src/styles.css`, "utf8"));
const settingsCss = resolveAccent(readFileSync(`${process.cwd()}/src/pages/settings/settings.css`, "utf8"));
const loginHtml = readFileSync(`${process.cwd()}/login.html`, "utf8").replaceAll("var(--bright)", "#2dd4bf");

function cssBlock(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`missing ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}
function variable(text: string, name: string): string {
  const value = text.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

describe("shell contrast tokens", () => {
  const light = cssBlock(styles, ":root {");
  const dark = cssBlock(styles, ':root[data-theme="dark"] {');

  it("keeps status bar state colours at AA on the bar background in both themes", () => {
    for (const [theme, block, bar] of [
      ["light", light, "#f5f5f5"],
      ["dark", dark, "#111a2b"],
    ] as const) {
      for (const name of ["--bar-ok", "--bar-warn", "--bar-bad"]) {
        const ratio = contrast(variable(block, name), bar);
        expect(ratio, `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps white text on filled active controls and the focus ring readable", () => {
    for (const [theme, block, surface] of [
      ["light", light, "#f4f6f9"],
      ["dark", dark, "#0b1220"],
    ] as const) {
      const bg = variable(block, "--rail-item-active-bg");
      expect(contrast("#ffffff", bg), `${theme} active fill`).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#ffffff", variable(block, "--rail-item-active-hover")), `${theme} active hover`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(variable(block, "--focus-ring"), surface), `${theme} focus ring`).toBeGreaterThanOrEqual(3);
      if (theme === "light") {
        expect(contrast(variable(block, "--focus-ring"), "#ffffff"), "light focus ring on white").toBeGreaterThanOrEqual(3);
      } else {
        expect(contrast(variable(block, "--focus-ring"), "#111a2b"), "dark focus ring on card").toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("keeps Settings active tabs, focus rings and muted copy at AA", () => {
    expect(settingsCss).toMatch(/\.settings-nav-tab\.is-active\s*\{[^}]*background:\s*#0f766e[^}]*color:\s*#fff/s);
    expect(settingsCss).toMatch(/:root\[data-theme="dark"\] \.settings-nav-tab\.is-active\s*\{[^}]*background:\s*#115e59/s);
    expect(contrast("#ffffff", "#0f766e")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", "#115e59")).toBeGreaterThanOrEqual(4.5);
    const page = cssBlock(settingsCss, ".settings-page {");
    const pageDark = cssBlock(settingsCss, ':root[data-theme="dark"] .settings-page {');
    for (const bg of ["#ffffff", "#f1f5f9", "#f4f6f9"]) {
      expect(contrast(variable(page, "--s-muted"), bg)).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ["#111a2b", "#0f172a", "#16213a"]) {
      expect(contrast(variable(pageDark, "--s-muted"), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps the login button, focus ring and muted copy at AA in both themes", () => {
    const lightLogin = cssBlock(loginHtml, ":root {");
    const darkLogin = cssBlock(loginHtml, ':root[data-theme="dark"] {');
    expect(contrast("#ffffff", variable(lightLogin, "--accent"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", variable(darkLogin, "--accent"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(variable(lightLogin, "--dim"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(variable(lightLogin, "--dim"), "#f4f6f9")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(variable(darkLogin, "--dim"), "#111a2b")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(variable(lightLogin, "--focus"), "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(variable(darkLogin, "--focus"), "#111a2b")).toBeGreaterThanOrEqual(3);
  });

  it("keeps Ant Design theme tokens and global tags at AA in both themes", () => {
    const lightTokens = themeTokens(false);
    const darkTokens = themeTokens(true);
    for (const [name, fg, bg] of [
      ["light primary button", "#ffffff", lightTokens.colorPrimary],
      ["dark primary button", "#ffffff", darkTokens.colorPrimary],
      ["light link/info", lightTokens.colorInfo, "#ffffff"],
      ["dark link/info", darkTokens.colorInfo, "#111a2b"],
      ["light success", lightTokens.colorSuccess, "#ffffff"],
      ["dark success", darkTokens.colorSuccess, "#111a2b"],
      ["light warning", lightTokens.colorWarning, "#ffffff"],
      ["dark warning", darkTokens.colorWarning, "#111a2b"],
      ["light error", lightTokens.colorError, "#ffffff"],
      ["dark error", darkTokens.colorError, "#111a2b"],
      ["light secondary", lightTokens.colorTextSecondary, "#ffffff"],
      ["light secondary on layout", lightTokens.colorTextSecondary, "#f4f6f9"],
      ["light description", lightTokens.colorTextDescription, "#ffffff"],
      ["light description on layout", lightTokens.colorTextDescription, "#f4f6f9"],
      ["light placeholder", lightTokens.colorTextPlaceholder, "#ffffff"],
      ["dark secondary", darkTokens.colorTextSecondary, "#111a2b"],
      ["dark description", darkTokens.colorTextDescription, "#111a2b"],
      ["dark placeholder", darkTokens.colorTextPlaceholder, "#111a2b"],
    ] as const) {
      expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    }

    const tagPairs: Array<[string, string, string]> = [
      ["default", "#334155", "#f1f5f9"],
      ["blue", "#1d4ed8", "#eff6ff"],
      ["geekblue", "#3730a3", "#eef2ff"],
      ["gold", "#92400e", "#fffbeb"],
      ["orange", "#9a3412", "#fff7ed"],
      ["green", "#166534", "#f0fdf4"],
      ["purple", "#6b21a8", "#faf5ff"],
      ["success", "#15803d", "#f0fdf4"],
      ["processing", "#0369a1", "#eff6ff"],
      ["warning", "#b45309", "#fffbeb"],
      ["error", "#b91c1c", "#fef2f2"],
    ];
    expect(contrast("#334155", "#f1f5f9"), "light tag default").toBeGreaterThanOrEqual(4.5);
    expect(styles).toContain(":root .ant-tag.ant-tag-filled { color: #334155; background: #f1f5f9; }");
    for (const [name, fg, bg] of tagPairs.filter(([name]) => name !== "default")) {
      expect(contrast(fg, bg), `light tag ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(styles).toContain(`.ant-tag-${name} { color: ${fg}; background: ${bg}; }`);
    }
    const darkTagPairs: Array<[string, string, string]> = [
      ["default", "#e2e8f0", "#1e293b"],
      ["blue", "#93c5fd", "#13233a"],
      ["geekblue", "#a5b4fc", "#1e1b4b"],
      ["gold", "#fcd34d", "#2a2312"],
      ["orange", "#fdba74", "#2a1a10"],
      ["green", "#86efac", "#12261c"],
      ["purple", "#d8b4fe", "#241433"],
      ["success", "#86efac", "#12261c"],
      ["processing", "#93c5fd", "#13233a"],
      ["warning", "#fcd34d", "#2a2110"],
      ["error", "#fca5a5", "#2a1518"],
    ];
    expect(contrast("#e2e8f0", "#1e293b"), "dark tag default").toBeGreaterThanOrEqual(4.5);
    expect(styles).toContain(':root[data-theme="dark"] .ant-tag.ant-tag-filled { color: #e2e8f0; background: #1e293b; }');
    for (const [name, fg, bg] of darkTagPairs.filter(([name]) => name !== "default")) {
      expect(contrast(fg, bg), `dark tag ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(styles).toContain(`:root[data-theme="dark"] .ant-tag.ant-tag-filled.ant-tag-${name} { color: ${fg}; background: ${bg}; }`);
    }
    expect(contrast("#5eead4", "#111a2b")).toBeGreaterThanOrEqual(4.5);
  });
});

import { readFileSync } from "node:fs";

const accents = readFileSync(`${process.cwd()}/src/accents.css`, "utf8");

// accentVars returns the custom properties accents.css sets for one accent.
export function accentVars(accent = "teal"): Record<string, string> {
  const selector = accent === "teal" ? ":root {" : `:root[data-accent="${accent}"] {`;
  const start = accents.indexOf(selector);
  if (start < 0) throw new Error(`missing accent ${accent}`);
  const block = accents.slice(start, accents.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(--accent-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

// resolveAccent replaces the accent variables in a stylesheet with the values
// one accent gives them, so a test can read the colours a page really paints.
export function resolveAccent(css: string, accent = "teal"): string {
  const vars = accentVars(accent);
  return css.replace(/var\((--accent-[\w-]+)\)/g, (_, name: string) => {
    if (!vars[name]) throw new Error(`${accent} does not set ${name}`);
    return vars[name];
  });
}

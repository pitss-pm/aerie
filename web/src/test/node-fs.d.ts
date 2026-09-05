// The web tsconfig only includes DOM/Vite types; this is the one Node API the
// stylesheet assertion test reads the source CSS with.
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
}

declare const process: { cwd(): string };

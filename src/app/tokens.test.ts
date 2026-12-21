import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** WCAG AA (§10): 4.5:1 for text, 3:1 for large text and graphics (dots, rings, team bars). */
const TEXT = 4.5;
const GRAPHIC = 3;

const css = readFileSync(fileURLToPath(new URL("./globals.css", import.meta.url)), "utf8");

function themeBlock(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block in globals.css`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** [foreground, background, minimum ratio] */
const PAIRS: Array<[string, string, number]> = [
  ["ink", "canvas", TEXT],
  ["ink", "surface", TEXT],
  ["ink", "surface-raised", TEXT],
  ["ink", "surface-sunken", TEXT],
  ["ink-muted", "surface", TEXT],
  ["ink-muted", "canvas", TEXT],
  ["ink-muted", "surface-sunken", TEXT],
  ["brand-ink", "brand", TEXT],
  ["brand-text", "surface", TEXT],
  ["brand-text", "canvas", TEXT],
  ["run-ink", "run", TEXT],
  ["boundary-ink", "boundary", TEXT],
  ["boundary-text", "surface", TEXT],
  ["wicket-ink", "wicket", TEXT],
  ["wicket-text", "surface", TEXT],
  ["warn", "surface", TEXT],
  ["offline", "surface", TEXT],
  ["ok", "surface", GRAPHIC],
  ["live", "surface", GRAPHIC],
  ["focus", "surface", GRAPHIC],
  ["focus", "canvas", GRAPHIC],
  ["scorebar-ink", "scorebar-from", TEXT],
  ["scorebar-ink", "scorebar-to", TEXT],
  ["scorebar-muted", "scorebar-to", TEXT],
  ["team-a", "scorebar-to", GRAPHIC],
  ["team-b", "scorebar-to", GRAPHIC],
  ["scorebar-live", "scorebar-to", GRAPHIC],
];

describe.each([
  ["light", ':root,\n[data-theme="light"]'],
  ["dark", '[data-theme="dark"]'],
])("%s theme tokens", (_name, selector) => {
  const tokens = themeBlock(selector);

  it.each(PAIRS)("%s on %s meets %s:1", (fg, bg, min) => {
    // Contrast is only checked on solid colours, so these must be plain #rrggbb.
    expect(tokens[fg], `--${fg}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(tokens[bg], `--${bg}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(min);
  });
});

describe("theme blocks", () => {
  it("both themes define the same tokens", () => {
    const light = themeBlock(':root,\n[data-theme="light"]');
    const dark = themeBlock('[data-theme="dark"]');
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });
});

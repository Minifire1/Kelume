import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { PALETTES } from "../living/palette";
import {
  DEFAULTS,
  PRESETS,
  ROLES,
  accentInk,
  applyColors,
  contrast,
  contrastIssues,
  emptyColorSet,
  noCustomColors,
  tokensFor,
} from "./colors";

const tokensCss = readFileSync(resolvePath(__dirname, "../styles/tokens.css"), "utf8");

function block(selector: string): string {
  const start = tokensCss.indexOf(`${selector} {`);
  return tokensCss.slice(start, tokensCss.indexOf("}", start));
}

describe("custom colours", () => {
  afterEach(() => {
    applyColors(noCustomColors(), "dark");
  });

  it("knows OMNIA's own colours as tokens.css has them", () => {
    const dark = block(':root[data-theme="dark"]');
    const light = block(':root[data-theme="light"]');
    for (const [mode, css] of [
      ["dark", dark],
      ["light", light],
    ] as const) {
      expect(css).toContain(`--accent: ${DEFAULTS[mode].accent};`);
      expect(css).toContain(`--ink-body: ${DEFAULTS[mode].text};`);
      expect(css).toContain(`--ink-muted: ${DEFAULTS[mode].textMuted};`);
      expect(css).toContain(`--surface-page: ${DEFAULTS[mode].background};`);
      expect(css).toContain(`--surface-frame: ${DEFAULTS[mode].frame};`);
      expect(css).toContain(`--surface-raised: ${DEFAULTS[mode].panel};`);
      expect(css).toContain(`--cloud: ${DEFAULTS[mode].cloud};`);
      expect(css).toContain(`--danger: ${DEFAULTS[mode].danger};`);
    }
  });

  it("has a label for every role", () => {
    expect(ROLES.map((r) => r.role).sort()).toEqual(Object.keys(emptyColorSet()).sort());
  });

  it.each(PRESETS.flatMap((p) => (["dark", "light"] as const).map((mode) => [p.name, mode, p] as const)))(
    "preset %s keeps every text readable in %s mode",
    (_name, mode, preset) => {
      expect(contrastIssues(preset.colors[mode], mode)).toEqual([]);
    },
  );

  it("flags text that is hard to read and says on what", () => {
    const set = { ...emptyColorSet(), title: "#2a2420" };
    const issues = contrastIssues(set, "dark");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.role).toBe("title");
    expect(issues[0]?.ratio).toBeLessThan(4.5);
  });

  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it("picks the button ink that reads best on the accent", () => {
    expect(accentInk("#ff8c4d")).toBe("#140c08");
    expect(accentInk("#b81f2b")).toBe("#ffffff");
  });

  it("writes only the roles that were set, with what they imply", () => {
    const tokens = tokensFor({ ...emptyColorSet(), accent: "#ff4d5a", title: "#5ed37a" }, "dark");
    expect(tokens).toEqual({
      "--accent": "#ff4d5a",
      "--accent-ink": "#140c08",
      "--accent-wash": "rgba(255, 77, 90, 0.12)",
      "--accent-glow": "rgba(255, 77, 90, 0.35)",
      "--ink-title": "#5ed37a",
    });
  });

  it("applies one mode's colours to <html> and the living lights, and takes them away again", () => {
    const colors = noCustomColors();
    colors.dark = { ...emptyColorSet(), accent: "#ff4d5a", title: "#5ed37a" };
    colors.light = { ...emptyColorSet(), accent: "#b81f2b" };
    const style = document.documentElement.style;

    applyColors(colors, "dark");
    expect(style.getPropertyValue("--accent")).toBe("#ff4d5a");
    expect(style.getPropertyValue("--ink-title")).toBe("#5ed37a");
    expect(PALETTES.local.b).toEqual([255, 77, 90]);

    applyColors(colors, "light");
    expect(style.getPropertyValue("--accent")).toBe("#b81f2b");
    expect(style.getPropertyValue("--ink-title")).toBe("");

    applyColors(noCustomColors(), "dark");
    expect(style.getPropertyValue("--accent")).toBe("");
    expect(PALETTES.local.b).toEqual([255, 140, 77]);
  });
});

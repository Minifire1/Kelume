/**
 * The user's own colours (v1.2.1, Settings > Appearance > Colors).
 *
 * Each colour role maps to one or more design tokens in styles/tokens.css.
 * A role left empty keeps Kelume's own colour for that mode. The chosen
 * values are written onto <html> as inline custom properties (CSSOM, so the
 * strict style-src CSP still holds), and the living graphics take theirs
 * from the same set.
 */
import { useEffect } from "react";

import type { ColorSet, CustomColors } from "../api/client";
import { living } from "../living/engine";
import { setLivingColors, type Rgb } from "../living/palette";

export type ColorRole = keyof ColorSet;
export type ColorMode = "dark" | "light";

export interface RoleInfo {
  role: ColorRole;
  label: string;
  hint: string;
  /** "main" roles are always shown; "more" ones sit behind "More colors". */
  group: "main" | "more";
}

export const ROLES: readonly RoleInfo[] = [
  { role: "accent", label: "Accent", hint: "Buttons, the selected item, local models and the living lights.", group: "main" },
  { role: "title", label: "Titles", hint: "Page, section and note headings.", group: "main" },
  { role: "text", label: "Text", hint: "Messages, notes and most labels.", group: "main" },
  { role: "background", label: "Background", hint: "The main working area.", group: "main" },
  { role: "textStrong", label: "Bright text", hint: "Names, emphasis and selected items.", group: "more" },
  { role: "textMuted", label: "Quiet text", hint: "Hints, times and other secondary text.", group: "more" },
  { role: "frame", label: "Side bar and bars", hint: "The rail, top bar and status strip.", group: "more" },
  { role: "panel", label: "Boxes and menus", hint: "Inputs, menus and selected segments.", group: "more" },
  { role: "line", label: "Lines", hint: "Dividers and outlines.", group: "more" },
  { role: "cloud", label: "Cloud", hint: "Cloud models, cost and their living lights.", group: "more" },
  { role: "danger", label: "Warnings", hint: "Errors and actions that delete things.", group: "more" },
];

/** Kelume's own colours, as in tokens.css. Lines are shown as the solid colour they read as. */
export const DEFAULTS: Record<ColorMode, Record<ColorRole, string>> = {
  dark: {
    accent: "#ff8c4d",
    title: "#f2ece6",
    text: "#cfc4bb",
    textStrong: "#f2ece6",
    textMuted: "#988b80",
    background: "#0f0d0c",
    frame: "#090807",
    panel: "#1b1715",
    line: "#29221e",
    cloud: "#8cd2ff",
    danger: "#ff5f6e",
  },
  light: {
    accent: "#b0441a",
    title: "#1c1b19",
    text: "#34322e",
    textStrong: "#1c1b19",
    textMuted: "#625e57",
    background: "#f8f7f3",
    frame: "#ebe8e1",
    panel: "#ffffff",
    line: "#d6d2c8",
    cloud: "#1e5a80",
    danger: "#a3261c",
  },
};

export function emptyColorSet(): ColorSet {
  return {
    accent: null,
    title: null,
    text: null,
    textStrong: null,
    textMuted: null,
    background: null,
    frame: null,
    panel: null,
    line: null,
    cloud: null,
    danger: null,
  };
}

export function noCustomColors(): CustomColors {
  return { dark: emptyColorSet(), light: emptyColorSet() };
}

function set(values: Partial<ColorSet>): ColorSet {
  return { ...emptyColorSet(), ...values };
}

export interface Preset {
  id: string;
  name: string;
  colors: CustomColors;
}

/** Ready-made sets. Every one keeps all text at 4.5:1 or more (checked in colors.test.ts). */
export const PRESETS: readonly Preset[] = [
  { id: "ember", name: "Ember", colors: noCustomColors() },
  {
    id: "signal",
    name: "Signal",
    colors: {
      dark: set({ accent: "#ff4d5a", danger: "#ffb347", background: "#0f0c0c", frame: "#090707", panel: "#1c1516" }),
      light: set({ accent: "#b81f2b", danger: "#8f5200" }),
    },
  },
  {
    id: "moss",
    name: "Moss",
    colors: {
      dark: set({
        accent: "#7fd68f",
        title: "#e6f2e8",
        background: "#0c0f0d",
        frame: "#070908",
        panel: "#151b17",
        line: "#212a24",
        textMuted: "#8a998e",
      }),
      light: set({ accent: "#246b33", title: "#14301c" }),
    },
  },
  {
    id: "glacier",
    name: "Glacier",
    colors: {
      dark: set({
        accent: "#79c2ff",
        cloud: "#ffb27a",
        background: "#0b0e12",
        frame: "#06080b",
        panel: "#141a21",
        line: "#1f2730",
        textMuted: "#8b96a3",
        text: "#c4cdd6",
        title: "#eef3f8",
        textStrong: "#eef3f8",
      }),
      light: set({ accent: "#1d5d9b", cloud: "#8a4a12" }),
    },
  },
  {
    id: "mono",
    name: "Mono",
    colors: {
      dark: set({ accent: "#e8e4de", background: "#0e0e0e", frame: "#080808", panel: "#1a1a1a", line: "#2a2a2a", textMuted: "#959595", text: "#c8c8c8" }),
      light: set({ accent: "#2b2b2b" }),
    },
  },
];

// ---- Colour maths ----

const HEX = /^#[0-9a-f]{6}$/i;

export function isHex(value: string): boolean {
  return HEX.test(value);
}

export function toRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
}

/** `t` of the way from `a` to `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = toRgb(a);
  const y = toRgb(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

function luminance(hex: string): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = toRgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ---- Resolving and checking a set ----

/** Every role's colour for a mode: the user's where set, Kelume's otherwise. */
export function resolve(colors: ColorSet, mode: ColorMode): Record<ColorRole, string> {
  const out = { ...DEFAULTS[mode] };
  for (const { role } of ROLES) {
    const value = colors[role];
    if (value !== null && isHex(value)) out[role] = value.toLowerCase();
  }
  return out;
}

/** Text on a button filled with `accent`: the darker or lighter ink, whichever reads better. */
export function accentInk(accent: string): string {
  const dark = "#140c08";
  const light = "#ffffff";
  return contrast(accent, dark) >= contrast(accent, light) ? dark : light;
}

export interface ContrastIssue {
  role: ColorRole;
  /** The surface it is hard to read on. */
  on: ColorRole;
  ratio: number;
}

/** WCAG AA for normal text. Accent, cloud and warning colours are also used as text, so they share it. */
export const MIN_CONTRAST = 4.5;

const READ_ON: readonly ColorRole[] = ["background", "frame", "panel"];
const INKS: readonly ColorRole[] = ["title", "text", "textStrong", "textMuted", "accent", "cloud", "danger"];

/** Every ink that falls under 4.5:1 on a surface, worst first per ink. */
export function contrastIssues(colors: ColorSet, mode: ColorMode): ContrastIssue[] {
  const c = resolve(colors, mode);
  const issues: ContrastIssue[] = [];
  for (const role of INKS) {
    let worst: ContrastIssue | null = null;
    for (const on of READ_ON) {
      const ratio = contrast(c[role], c[on]);
      if (ratio < MIN_CONTRAST && (worst === null || ratio < worst.ratio)) worst = { role, on, ratio };
    }
    if (worst) issues.push(worst);
  }
  return issues;
}

// ---- Applying ----

/** The custom properties a set overrides for one mode. Roles left empty write nothing. */
export function tokensFor(colors: ColorSet, mode: ColorMode): Record<string, string> {
  const c = resolve(colors, mode);
  const out: Record<string, string> = {};
  const dark = mode === "dark";
  if (colors.accent) {
    out["--accent"] = c.accent;
    out["--accent-ink"] = accentInk(c.accent);
    out["--accent-wash"] = rgba(c.accent, dark ? 0.12 : 0.14);
    out["--accent-glow"] = rgba(c.accent, dark ? 0.35 : 0.25);
  }
  if (colors.title) out["--ink-title"] = c.title;
  if (colors.text) out["--ink-body"] = c.text;
  if (colors.textStrong) out["--ink-strong"] = c.textStrong;
  if (colors.textMuted) out["--ink-muted"] = c.textMuted;
  if (colors.background) out["--surface-page"] = c.background;
  if (colors.frame) out["--surface-frame"] = c.frame;
  if (colors.panel) out["--surface-raised"] = c.panel;
  if (colors.line) {
    out["--rule"] = c.line;
    out["--rule-strong"] = mix(c.line, c.text, 0.3);
  }
  if (colors.cloud) {
    out["--cloud"] = c.cloud;
    out["--cloud-wash"] = rgba(c.cloud, dark ? 0.1 : 0.14);
  }
  if (colors.danger) {
    out["--danger"] = c.danger;
    out["--danger-wash"] = rgba(c.danger, dark ? 0.12 : 0.14);
  }
  return out;
}

/** Every property tokensFor can write, so a role cleared later is removed again. */
const ALL_TOKENS = [
  "--accent",
  "--accent-ink",
  "--accent-wash",
  "--accent-glow",
  "--ink-title",
  "--ink-body",
  "--ink-strong",
  "--ink-muted",
  "--surface-page",
  "--surface-frame",
  "--surface-raised",
  "--rule",
  "--rule-strong",
  "--cloud",
  "--cloud-wash",
  "--danger",
  "--danger-wash",
];

/** The three lights of one living hue, from its base colour. */
function lights(base: string): { a: Rgb; b: Rgb; c: Rgb } {
  return { a: toRgb(mix(base, "#ffffff", 0.3)), b: toRgb(base), c: toRgb(mix(base, "#ffffff", 0.5)) };
}

export function currentMode(): ColorMode {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** Writes one mode's colours onto <html> and the living graphics. */
export function applyColors(colors: CustomColors, mode: ColorMode): void {
  const set = colors[mode];
  const style = document.documentElement.style;
  const tokens = tokensFor(set, mode);
  for (const name of ALL_TOKENS) {
    const value = tokens[name];
    if (value === undefined) style.removeProperty(name);
    else style.setProperty(name, value);
  }
  setLivingColors({
    local: set.accent ? lights(set.accent) : null,
    cloud: set.cloud ? lights(set.cloud) : null,
    fault: set.danger ? lights(set.danger) : null,
  });
  living.repaint();
}

/** Keeps <html> in step with the saved colours and with light/dark switches. */
export function useAppliedColors(colors: CustomColors | undefined): void {
  useEffect(() => {
    const value = colors ?? noCustomColors();
    const apply = () => { applyColors(value, currentMode()); };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { observer.disconnect(); };
  }, [colors]);
}

/**
 * Colours for the living graphics. Canvases cannot read CSS variables cheaply, so the values mirror the Ember and Ice
 * tokens in tokens.css, and custom colours (v1.2.1) are pushed in with setLivingColors. The drawing code reads
 * PALETTES on every frame, so a change shows on the next one.
 */
export type Rgb = readonly [number, number, number];

export type Hue = "local" | "cloud" | "fault";

export interface Palette {
  a: Rgb;
  b: Rgb;
  c: Rgb;
}

export const PALETTES: Record<Hue, Palette> = {
  local: { a: [255, 184, 130], b: [255, 140, 77], c: [255, 205, 165] },
  cloud: { a: [175, 222, 255], b: [140, 210, 255], c: [190, 210, 255] },
  fault: { a: [255, 150, 160], b: [255, 95, 110], c: [220, 160, 170] },
};

const OWN: Record<Hue, Palette> = {
  local: { ...PALETTES.local },
  cloud: { ...PALETTES.cloud },
  fault: { ...PALETTES.fault },
};

/** Replaces a hue's lights with the user's, or restores Kelume's own where `null`. */
export function setLivingColors(custom: Record<Hue, Palette | null>): void {
  for (const hue of ["local", "cloud", "fault"] as const) {
    Object.assign(PALETTES[hue], custom[hue] ?? OWN[hue]);
  }
}

export const WARM_WHITE: Rgb = [255, 236, 220];

/** Warm yellow-white of notes and memory. */
export const POLLEN: Rgb = [236, 220, 174];

export function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

import { PALETTES, rgba } from "./palette";

/** The ambient state the Field shows: how energetic the model is, and whose light it is. */
export interface FieldState {
  /** 0 (asleep) to 1 (speaking). Eased toward `target` by the engine. */
  energy: number;
  cloud: boolean;
  /** Where the light gathers, as fractions of the canvas. */
  focus: { x: number; y: number };
  /** Seconds the engine has run; steady, for motion that never changes speed. */
  t: number;
  /** Drift phase: grows by dt times a speed that follows the energy, so it never jumps when the energy changes. */
  drift: number;
  /** Travel of light pulses along strands, integrated the same way. */
  flow: number;
}

const BLOBS = [
  { x: 0.25, y: 0.3, r: 0.55, p: 0 },
  { x: 0.78, y: 0.25, r: 0.45, p: 2 },
  { x: 0.6, y: 0.85, r: 0.6, p: 4 },
] as const;

/**
 * Three soft lights drifting on a tiny canvas that CSS scales up. They slow
 * and dim when the model sleeps and gather toward the reply when it speaks.
 */
export function drawField(g: CanvasRenderingContext2D, W: number, H: number, f: FieldState): void {
  g.clearRect(0, 0, W, H);
  g.globalCompositeOperation = "lighter";
  const pal = PALETTES[f.cloud ? "cloud" : "local"];
  const colours = [pal.b, pal.a, pal.c] as const;
  BLOBS.forEach((b, i) => {
    const pull = 1 - f.energy * 0.6;
    const x = (b.x + Math.sin(f.drift + b.p) * 0.06) * pull + f.focus.x * f.energy * 0.6;
    const y = (b.y + Math.cos(f.drift * 0.8 + b.p) * 0.05) * pull + f.focus.y * f.energy * 0.6;
    const grad = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, b.r * W * (0.7 + f.energy * 0.25));
    grad.addColorStop(0, rgba(colours[i] ?? pal.b, 0.05 + f.energy * 0.16));
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  });
  g.globalCompositeOperation = "source-over";
}

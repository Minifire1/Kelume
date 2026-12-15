import { PALETTES, WARM_WHITE, rgba, type Hue } from "./palette";

/**
 * What the model is doing, as the Nucleus shows it. Every state is drawn from
 * a fact Kelume knows: Ollama's answer, what it holds in memory, a reply in
 * progress.
 */
export type ModelState = "asleep" | "waking" | "ready" | "thinking" | "speaking" | "fault";

/** How fast each state turns the Nucleus. */
const SPEED: Record<ModelState, number> = { asleep: 0, waking: 1.4, ready: 0.35, thinking: 2.6, speaking: 1.2, fault: 0.15 };

interface Strand {
  ax: number;
  ay: number;
  sx: number;
  sy: number;
}

interface Mote {
  r: number;
  inc: number;
  node: number;
  ph: number;
  sp: number;
  sz: number;
}

export interface DrawContext {
  state: ModelState;
  cloud: boolean;
  /** Seconds since the last frame; 0 draws a still frame. */
  dt: number;
  /** Reduced motion: nothing turns or pulses. */
  reduced: boolean;
  /** Beats per second while a reply is written (follows the real token rate). */
  beatHz: number;
  now: number;
  /** 1 while the engine runs, easing to 0 as it winds down to rest, so the motion slows instead of freezing. */
  rest: number;
}

/**
 * The Nucleus: three lights circling a core, great-circle strands on a slowly
 * turning sphere, motes on tilted orbits, and (large sizes only) halo arcs.
 * Detail scales with size.
 */
export class Nucleus {
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly px: number;
  private readonly big: boolean;
  private t: number;
  private wake = 0;
  /** Turning speed, eased toward the state's speed so a state change never jerks the motion. */
  private speed = 0;
  private spread = 1.6;
  private fresh = true;
  private readonly strands: Strand[];
  private readonly motes: Mote[];

  constructor(canvas: HTMLCanvasElement, size: number, rand: () => number) {
    this.canvas = canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.px = Math.round(size * 1.9 * dpr);
    canvas.width = canvas.height = this.px;
    this.g = canvas.getContext("2d");
    this.big = size > 60;
    const strandCount = this.big ? 11 : size > 26 ? 5 : 4;
    const moteCount = this.big ? 46 : size > 26 ? 10 : 7;
    this.t = rand() * 10;
    this.strands = Array.from({ length: strandCount }, () => ({
      ax: rand() * 6.28,
      ay: rand() * 6.28,
      sx: (rand() - 0.5) * 0.6,
      sy: (rand() - 0.5) * 0.5,
    }));
    this.motes = Array.from({ length: moteCount }, () => ({
      r: 1.05 + rand() * 0.6,
      inc: (rand() - 0.5) * 2.2,
      node: rand() * 6.28,
      ph: rand() * 6.28,
      sp: 0.4 + rand() * 0.9,
      sz: 0.6 + rand() * 1.2,
    }));
  }

  /** True while the state keeps this Nucleus moving on its own. */
  static animated(state: ModelState): boolean {
    return state === "waking" || state === "thinking" || state === "speaking";
  }

  draw({ state, cloud, dt, reduced, beatHz, now, rest }: DrawContext): void {
    const g = this.g;
    if (!g) return;
    const hue: Hue = cloud ? "cloud" : state === "fault" ? "fault" : "local";
    const pal = PALETTES[hue];
    const S = this.px;
    const C = S / 2;
    const R = S * 0.19;

    // The first frame, and a still frame, start at the state's own values instead of easing toward them.
    const snap = dt === 0 || this.fresh ? 1 : 0;
    this.fresh = false;
    this.speed += (SPEED[state] * rest - this.speed) * Math.min(1, dt * 3 + snap);
    this.t += dt * this.speed * (reduced ? 0 : 1);
    const t = this.t;
    // At dt 0 (a still frame) the glow snaps to its target instead of easing.
    this.wake += ((state === "asleep" ? 0 : 1) - this.wake) * Math.min(1, dt * 1.5 + (dt ? 0 : 1));
    const pulse = state === "speaking" && !reduced ? 0.5 + 0.5 * Math.cos((now / 1000) * beatHz * 6.283) : 0;
    const breath = state === "ready" ? 0.5 + 0.5 * Math.sin(t * 0.9) : 1;
    const life = this.wake * (state === "fault" ? 0.45 : 1);

    g.clearRect(0, 0, S, S);
    g.globalCompositeOperation = "lighter";

    const halo = g.createRadialGradient(C, C, 0, C, C, R * 2.4);
    halo.addColorStop(0, rgba(pal.b, 0.28 * life + 0.12 * pulse));
    halo.addColorStop(0.45, rgba(pal.b, 0.08 * life));
    halo.addColorStop(1, rgba(pal.b, 0));
    g.fillStyle = halo;
    g.fillRect(0, 0, S, S);

    // Core: three lights circling each other.
    for (let i = 0; i < 3; i++) {
      const a = t * 0.8 + i * 2.09;
      const o = R * (0.28 + (state === "waking" ? 0.25 * (0.5 + 0.5 * Math.sin(t * 3)) : 0));
      const x = C + Math.cos(a) * o;
      const y = C + Math.sin(a) * o;
      const r = R * (0.75 + 0.15 * pulse);
      const light = g.createRadialGradient(x, y, 0, x, y, r);
      light.addColorStop(0, rgba(i === 1 ? WARM_WHITE : pal.a, 0.85 * life * (0.75 + 0.25 * breath)));
      light.addColorStop(0.5, rgba(pal.b, 0.35 * life));
      light.addColorStop(1, rgba(pal.b, 0));
      g.fillStyle = light;
      g.beginPath();
      g.arc(x, y, r, 0, 6.28);
      g.fill();
    }

    // Strands: great circles of a turning sphere, the front brighter than the back.
    const sphere = R * 1.25 * (1 + 0.04 * pulse);
    g.lineWidth = Math.max(0.6, S / 260);
    const steps = this.big ? 64 : 28;
    this.strands.forEach((q, j) => {
      const ax = q.ax + t * q.sx;
      const ay = q.ay + t * q.sy;
      const cxa = Math.cos(ax);
      const sxa = Math.sin(ax);
      const cya = Math.cos(ay);
      const sya = Math.sin(ay);
      let prev: [number, number] | null = null;
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * 6.283;
        const x = Math.cos(u);
        const y = Math.sin(u);
        const y2 = y * cxa;
        const z2 = y * sxa;
        const x3 = x * cya + z2 * sya;
        const z3 = -x * sya + z2 * cya;
        const px = C + x3 * sphere;
        const py = C + y2 * sphere;
        if (prev) {
          const alpha = (0.07 + 0.33 * ((z3 + 1) / 2)) * life;
          g.strokeStyle = rgba(j % 3 ? pal.a : WARM_WHITE, alpha);
          g.beginPath();
          g.moveTo(prev[0], prev[1]);
          g.lineTo(px, py);
          g.stroke();
        }
        prev = [px, py];
      }
    });

    // Motes on tilted orbits; waking pulls them in from far away.
    // Waking draws them in and out in a slow breath; the old sawtooth snapped back every three turns.
    const spreadTarget = state === "waking" ? 1.25 + 0.25 * Math.sin(t * 1.1) : state === "asleep" ? 1.6 : 1;
    this.spread += (spreadTarget - this.spread) * Math.min(1, dt * 2.5 + snap);
    const spread = this.spread;
    for (const o of this.motes) {
      const a = o.ph + t * o.sp;
      const x = Math.cos(a) * o.r * spread;
      const y = Math.sin(a) * o.r * spread * Math.cos(o.inc);
      const z = Math.sin(a) * Math.sin(o.inc);
      const cn = Math.cos(o.node);
      const sn = Math.sin(o.node);
      const X = x * cn - y * sn;
      const Y = x * sn + y * cn;
      const depth = (z + 1) / 2;
      const r = Math.max(0.6, o.sz * (S / 160) * (0.6 + 0.8 * depth));
      g.fillStyle = rgba(depth > 0.6 ? [255, 240, 228] : pal.a, (0.15 + 0.75 * depth) * life);
      g.beginPath();
      g.arc(C + X * R * 1.6, C + Y * R * 1.6, r, 0, 6.28);
      g.fill();
    }

    // Halo arcs: segments of an outer ring, on large sizes only.
    if (this.big) {
      g.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const a0 = -t * 0.25 + i * 2.09;
        g.strokeStyle = rgba(pal.a, 0.22 * life + 0.05);
        g.beginPath();
        g.arc(C, C, R * 2.05, a0, a0 + 1.3);
        g.stroke();
        g.strokeStyle = rgba(pal.a, 0.1 * life + 0.04);
        g.beginPath();
        g.arc(C, C, R * 2.3, -a0 * 1.3, -a0 * 1.3 + 0.5);
        g.stroke();
      }
    }

    // Asleep: only an outline remains.
    if (life < 0.05) {
      g.globalCompositeOperation = "source-over";
      g.strokeStyle = "rgba(255,210,180,.22)";
      g.lineWidth = Math.max(1, S / 180);
      g.beginPath();
      g.arc(C, C, R * 1.25, 0, 6.28);
      g.stroke();
    }
    g.globalCompositeOperation = "source-over";
  }
}

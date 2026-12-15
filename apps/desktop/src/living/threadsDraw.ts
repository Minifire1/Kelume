import { PALETTES, POLLEN, rgba } from "./palette";
import type { FieldState } from "./fieldDraw";

/** Seven strands of light drifting across a page. They lean toward the reply and carry pulses while the model is busy. */
interface Strand {
  base: number;
  amp: number;
  f1: number;
  f2: number;
  s: number;
  p: number;
  /** Pollen-coloured: stands for notes and memory. */
  mem: boolean;
  pulses: [number, number];
}

export function makeStrands(rand: () => number): Strand[] {
  return Array.from({ length: 7 }, (_, i) => ({
    base: 0.18 + i * 0.11 + rand() * 0.05,
    amp: 0.04 + rand() * 0.06,
    f1: 1.5 + rand() * 2,
    f2: 3 + rand() * 3,
    s: 0.08 + rand() * 0.12,
    p: rand() * 6.28,
    mem: i === 2 || i === 5,
    pulses: [rand(), rand()],
  }));
}

const STEPS = 48;

export function drawThreads(g: CanvasRenderingContext2D, W: number, H: number, strands: Strand[], f: FieldState): void {
  g.clearRect(0, 0, W, H);
  g.globalCompositeOperation = "lighter";
  const pal = PALETTES[f.cloud ? "cloud" : "local"];
  strands.forEach((st, k) => {
    const col = st.mem ? POLLEN : k % 2 ? pal.a : pal.b;
    const pts: [number, number][] = [];
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      // Strands lean toward the focus when energy is high: the room attends to the reply.
      const pull = f.energy * 0.35 * Math.exp(-((u - f.focus.x) ** 2) / 0.08);
      const y =
        st.base +
        Math.sin(u * st.f1 * Math.PI + f.t * st.s + st.p) * st.amp +
        Math.sin(u * st.f2 * Math.PI - f.t * st.s * 1.7) * st.amp * 0.4;
      pts.push([(u * 1.2 - 0.1) * W, (y + (f.focus.y - y) * pull) * H]);
    }
    const alpha = (st.mem ? 0.06 : 0.045) + f.energy * 0.13;
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, rgba(col, 0));
    grad.addColorStop(0.3, rgba(col, alpha));
    grad.addColorStop(0.7, rgba(col, alpha * 0.8));
    grad.addColorStop(1, rgba(col, 0));
    const line = () => {
      g.beginPath();
      pts.forEach((p, i) => {
        if (i) g.lineTo(p[0], p[1]);
        else g.moveTo(p[0], p[1]);
      });
      g.stroke();
    };
    g.strokeStyle = grad;
    g.lineWidth = 5;
    g.globalAlpha = 0.22;
    line();
    g.lineWidth = 1;
    g.globalAlpha = 1;
    line();
    // Light pulses travel along a strand only while the model is thinking or speaking.
    if (f.energy > 0.5) {
      for (const phase of st.pulses) {
        // Between two points of the strand, so the pulse glides instead of hopping point to point.
        const at = (((f.flow + phase) % 1) + 1) % 1 * STEPS;
        const i = Math.min(STEPS - 1, Math.floor(at));
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        const k = at - i;
        const p: [number, number] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
        const r = 2.5 + f.energy * 2.5;
        const glow = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
        glow.addColorStop(0, rgba(col, 0.55 * f.energy));
        glow.addColorStop(1, rgba(col, 0));
        g.fillStyle = glow;
        g.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
      }
    }
  });
  g.globalCompositeOperation = "source-over";
}

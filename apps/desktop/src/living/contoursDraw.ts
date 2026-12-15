import { PALETTES, rgba } from "./palette";
import type { FieldState } from "./fieldDraw";

/*
 * Thought contours: the isolines of a slowly moving landscape behind the
 * conversation, a hill rising under the newest reply. While the model
 * speaks, ripples travel out from it. Calm, it is a still map; the lines
 * move only while the loop runs (see engine.ts).
 */

const COLS = 96;
const LEVELS = [0.16, 0.26, 0.37, 0.5, 0.65, 0.82];

export const CONTOURS_W = 480;
export const CONTOURS_H = 300;

/** Line segments of one marching-squares cell, as pairs of edges: 0 top, 1 right, 2 bottom, 3 left. */
const CASES: readonly (readonly [number, number][])[] = [
  [],
  [[3, 2]],
  [[2, 1]],
  [[3, 1]],
  [[0, 1]],
  [[3, 0], [2, 1]],
  [[0, 2]],
  [[3, 0]],
  [[3, 0]],
  [[0, 2]],
  [[3, 2], [0, 1]],
  [[0, 1]],
  [[3, 1]],
  [[2, 1]],
  [[3, 2]],
  [],
];

/** The height of the landscape at (u, v) in 0..1 units of width; `aspect` is height over width. */
export function landscape(u: number, v: number, aspect: number, f: FieldState, focus: { x: number; y: number }): number {
  const dx = u - focus.x;
  const dy = (v - focus.y) * aspect;
  const d = Math.hypot(dx, dy);
  const hill = Math.exp(-(d * d) / 0.045);
  const swell =
    (Math.sin(u * 7 + f.t * 0.11) + Math.cos(v * 9 - f.t * 0.08) + Math.sin((u + v) * 11 + f.t * 0.06)) / 3;
  const ripple = f.energy > 0.55 ? 0.1 * (f.energy - 0.5) * 2 * Math.sin(d * 38 - f.t * 2.4) * Math.exp(-d * 2.2) : 0;
  return 0.55 * hill + 0.2 * swell + 0.25 + ripple;
}

export function drawContours(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  f: FieldState,
  focus: { x: number; y: number },
): void {
  g.clearRect(0, 0, W, H);
  const aspect = H / W;
  const rows = Math.max(8, Math.round(COLS * aspect));
  const grid = new Float32Array((COLS + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= COLS; i++) {
      grid[j * (COLS + 1) + i] = landscape(i / COLS, j / rows, aspect, f, focus);
    }
  }
  const pal = PALETTES[f.cloud ? "cloud" : "local"];
  const cw = W / COLS;
  const ch = H / rows;
  g.lineWidth = 1;
  LEVELS.forEach((level, k) => {
    g.strokeStyle = rgba(pal.b, 0.05 + 0.025 * k + f.energy * 0.05);
    g.beginPath();
    const at = (i: number, j: number) => grid[j * (COLS + 1) + i] ?? 0;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < COLS; i++) {
        const tl = at(i, j);
        const tr = at(i + 1, j);
        const br = at(i + 1, j + 1);
        const bl = at(i, j + 1);
        const index = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
        const segments = CASES[index] ?? [];
        const x0 = i * cw;
        const y0 = j * ch;
        const point = (edge: number): [number, number] => {
          switch (edge) {
            case 0:
              return [x0 + cw * ((level - tl) / (tr - tl || 1)), y0];
            case 1:
              return [x0 + cw, y0 + ch * ((level - tr) / (br - tr || 1))];
            case 2:
              return [x0 + cw * ((level - bl) / (br - bl || 1)), y0 + ch];
            default:
              return [x0, y0 + ch * ((level - tl) / (bl - tl || 1))];
          }
        };
        for (const [a, b] of segments) {
          const p = point(a);
          const q = point(b);
          g.moveTo(p[0], p[1]);
          g.lineTo(q[0], q[1]);
        }
      }
    }
    g.stroke();
  });
}

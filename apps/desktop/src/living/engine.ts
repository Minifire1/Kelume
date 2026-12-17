import { motionReduced } from "../shell/motion";
import { drawField, type FieldState } from "./fieldDraw";
import { Nucleus, type ModelState } from "./nucleusDraw";
import { CONTOURS_H, CONTOURS_W, drawContours } from "./contoursDraw";
import { drawThreads, makeStrands } from "./threadsDraw";

/*
 * The living engine: one animation loop for the Field and every Nucleus.
 * It draws on every display frame, with motion measured in real time, so it
 * stays smooth on any refresh rate and a late frame never makes it hop. It
 * does not run at all while the window is hidden, while nothing on screen
 * is moving, or under reduced motion (then each change draws one still
 * frame). Everything it shows comes from state the app already knows; it
 * adds no timers of its own.
 */

/** Seconds of stillness before the motion winds down, and how fast it slows to rest. */
const CALM_SECONDS = 8;
const REST_RATE = 2.2;
const FIELD_W = 160;
const FIELD_H = 100;
/** A reply with no token rate yet pulses at this many beats a second. */
const DEFAULT_BEAT_HZ = 1.6;

interface Registered {
  host: HTMLElement;
  core: Nucleus;
}

let seed = 7;
function rand(): number {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}

const nuclei = new Set<Registered>();
let fieldCanvas: HTMLCanvasElement | null = null;
let threadsCanvas: HTMLCanvasElement | null = null;
let contours: { canvas: HTMLCanvasElement; focus: () => { x: number; y: number } } | null = null;
const THREADS_W = 560;
const THREADS_H = 350;
const strands = makeStrands(rand);
const field: FieldState = { energy: 0.25, cloud: false, focus: { x: 0.55, y: 0.62 }, t: 0, drift: 0, flow: 0 };
let energyTarget = 0.25;
let beatHz = DEFAULT_BEAT_HZ;
let rafId = 0;
let lastFrame = 0;
let calm = 0;
let frameNo = 0;
/** 1 = full motion, 0 = at rest. Eases down once everything is calm, and back up on the next change, so nothing freezes or starts with a jump. */
let rest = 1;
let windingDown = false;
/** An awake model keeps a slow idle movement (v1.2.2): the level the motion rests at instead of 0. */
let idleOn = false;
const IDLE_REST = 0.3;
/** At idle rest the motion is slow, so it is drawn at most this often (v1.2.4: was every other frame, 30 a second). */
const IDLE_FRAME_MS = 50;

function stateOf(host: HTMLElement): { state: ModelState; cloud: boolean } {
  return { state: (host.dataset.state as ModelState | undefined) ?? "ready", cloud: host.dataset.cloud === "true" };
}

function shown(host: HTMLElement): boolean {
  return host.isConnected && host.offsetParent !== null;
}

function drawFrame(dt: number, reduced: boolean): boolean {
  const now = performance.now();
  const restLevel = windingDown ? (idleOn ? IDLE_REST : 0) : 1;
  if (dt > 0) rest += (restLevel - rest) * (1 - Math.exp(-dt * (windingDown ? REST_RATE : REST_RATE * 1.5)));
  field.t += reduced ? 0 : dt * rest;
  // Frame-rate independent easing, and phases that grow by speed times time: changing the energy changes how fast they run, never where they are.
  const ease = reduced || dt === 0 ? 1 : 1 - Math.exp(-dt * 2.2);
  field.energy += (energyTarget - field.energy) * ease;
  if (!reduced) {
    field.drift += dt * rest * (0.05 + field.energy * 0.25);
    field.flow += dt * rest * (0.06 + field.energy * 0.12);
  }
  const fieldCtx = fieldCanvas?.getContext("2d");
  if (fieldCanvas && fieldCtx) drawField(fieldCtx, FIELD_W, FIELD_H, field);

  const threadsCtx = threadsCanvas?.getContext("2d");
  if (threadsCanvas && threadsCtx && shown(threadsCanvas)) drawThreads(threadsCtx, THREADS_W, THREADS_H, strands, field);

  const contoursCtx = contours?.canvas.getContext("2d");
  // The contours are the heaviest picture and move slowly: every other frame is plenty (and a still frame always draws).
  if (contours && contoursCtx && shown(contours.canvas) && (dt === 0 || (frameNo & 1) === 0)) {
    drawContours(contoursCtx, CONTOURS_W, CONTOURS_H, field, contours.focus());
  }

  let moving = false;
  for (const item of nuclei) {
    if (!shown(item.host)) continue;
    const { state, cloud } = stateOf(item.host);
    item.core.draw({ state, cloud, dt, reduced, beatHz, now, rest });
    if (Nucleus.animated(state)) moving = true;
  }
  return moving || Math.abs(energyTarget - field.energy) > 0.003 || energyTarget > 0.3;
}

function loop(now: number): void {
  rafId = requestAnimationFrame(loop);
  // The idle movement is slow: 20 draws a second is plenty and saves power. (A frame is
  // let through a little early so a 60 Hz screen settles on every third one.)
  if (windingDown && idleOn && rest < IDLE_REST + 0.05 && now - lastFrame < IDLE_FRAME_MS - 4) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;
  frameNo++;
  if (drawFrame(dt, false)) {
    calm = 0;
    windingDown = false;
  } else if ((calm += dt) > CALM_SECONDS) {
    windingDown = true;
    // Rest reached: nothing is visibly moving any more, so the loop can stop without a freeze.
    // With the idle movement on, it never gets there: the loop keeps running.
    if (rest < 0.02) stop();
  }
}

function stop(): void {
  cancelAnimationFrame(rafId);
  rafId = 0;
  calm = 0;
}

/** Draws now and keeps drawing while something moves. Call after any change the graphics show. */
function wake(): void {
  if (document.hidden) return;
  calm = 0;
  windingDown = false;
  if (motionReduced()) {
    stop();
    drawFrame(0, true);
    return;
  }
  if (rafId === 0) {
    lastFrame = performance.now();
    rafId = requestAnimationFrame(loop);
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else wake();
  });
  // The Motion setting changes <html data-motion>: redraw as still, or start moving.
  new MutationObserver(wake).observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
}

export const living = {
  /** While true, the motion rests at a slow idle instead of stopping (a model is awake and the setting is on). */
  setIdle(on: boolean): void {
    if (idleOn === on) return;
    idleOn = on;
    wake();
  },

  /** Draws again, for a change that only the colours show (custom colours, v1.2.1). */
  repaint(): void {
    wake();
  },

  /** Draws a Nucleus into `canvas` for as long as the returned function is not called. `host` carries data-state and data-cloud. */
  attachNucleus(host: HTMLElement, canvas: HTMLCanvasElement, size: number): () => void {
    const item: Registered = { host, core: new Nucleus(canvas, size, rand) };
    nuclei.add(item);
    wake();
    return () => {
      nuclei.delete(item);
    };
  },

  attachField(canvas: HTMLCanvasElement): () => void {
    canvas.width = FIELD_W;
    canvas.height = FIELD_H;
    fieldCanvas = canvas;
    wake();
    return () => {
      if (fieldCanvas === canvas) fieldCanvas = null;
    };
  },

  /** Draws the light threads into `canvas` (Home). */
  attachThreads(canvas: HTMLCanvasElement): () => void {
    canvas.width = THREADS_W;
    canvas.height = THREADS_H;
    threadsCanvas = canvas;
    wake();
    return () => {
      if (threadsCanvas === canvas) threadsCanvas = null;
    };
  },

  /** Draws the thought contours into `canvas` (Chat). `focus` says where the newest reply is, as fractions of the canvas. */
  attachContours(canvas: HTMLCanvasElement, focus: () => { x: number; y: number }): () => void {
    canvas.width = CONTOURS_W;
    canvas.height = CONTOURS_H;
    const item = { canvas, focus };
    contours = item;
    wake();
    return () => {
      if (contours === item) contours = null;
    };
  },

  /** How energetic the model is, 0 to 1, and whether the light is cloud (Ice) or local (Ember). */
  setField(energy: number, cloud: boolean): void {
    energyTarget = energy;
    field.cloud = cloud;
    wake();
  },

  /** Tokens a second of the reply being written; the Nucleus pulses at a pace that follows it. Null forgets it. */
  setTokenRate(tokensPerSecond: number | null): void {
    beatHz = tokensPerSecond === null ? DEFAULT_BEAT_HZ : Math.min(3.5, Math.max(0.8, tokensPerSecond / 8));
  },

  /** Redraw after a state change. */
  wake,

  /** Draws one still frame when the loop is not running (after a scroll or a resize). */
  redraw(): void {
    if (rafId === 0 && !document.hidden) drawFrame(0, motionReduced());
  },
};

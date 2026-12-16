/**
 * Kelume's interface sounds (v1.2.1).
 *
 * Every sound is synthesised on the spot with Web Audio: there are no audio
 * files, no samples and no dependencies. The set follows the "living light"
 * identity: soft sine and triangle tones with a quick, gentle attack, a short
 * warm tail and one small shared room. All pitches come from one five-note
 * scale (D major pentatonic), so sounds that overlap never clash.
 *
 * Nothing here touches the DOM or app state; `sound/index.ts` decides when a
 * sound may play (setting, volume, hidden window, throttling).
 */

export type SoundName =
  | "tap"
  | "toggleOn"
  | "toggleOff"
  | "open"
  | "close"
  | "send"
  | "reply"
  | "wake"
  | "notify"
  | "error";

/** Every sound, in the order Settings and the preview list them. */
export const SOUNDS: readonly { name: SoundName; label: string; when: string }[] = [
  { name: "tap", label: "Tap", when: "Pressing a button" },
  { name: "toggleOn", label: "Switch on", when: "Turning an option on" },
  { name: "toggleOff", label: "Switch off", when: "Turning an option off" },
  { name: "open", label: "Open", when: "A panel, menu or dialog opens" },
  { name: "close", label: "Close", when: "A panel, menu or dialog closes" },
  { name: "send", label: "Send", when: "Your message leaves" },
  { name: "reply", label: "Reply done", when: "A reply has finished" },
  { name: "wake", label: "Model waking", when: "A local model starts loading" },
  { name: "notify", label: "Notice", when: "A notice appears" },
  { name: "error", label: "Problem", when: "Something went wrong" },
];

// D major pentatonic, in Hz.
const D4 = 293.66;
const E4 = 329.63;
const Fs4 = 369.99;
const A4 = 440;
const B4 = 493.88;
const D5 = 587.33;
const E5 = 659.25;
const Fs5 = 739.99;
const A5 = 880;
const D3 = 146.83;
const A3 = 220;

/** How loud the loudest sound is at volume 100%. Kept well under clipping. */
const HEADROOM = 0.32;

interface Voice {
  /** Start offset in seconds from "now". */
  at?: number;
  freq: number;
  /** Frequency the voice glides to over its length. */
  glideTo?: number;
  type?: OscillatorType;
  /** Peak level, 0..1 before the master volume. */
  gain: number;
  attack?: number;
  /** Seconds from peak to near silence. */
  decay: number;
  /** A quieter partial an octave and a fifth up, for a glassy edge. */
  shimmer?: number;
  /** Share of this voice sent to the room. */
  room?: number;
}

interface Breath {
  at?: number;
  /** Band-pass centre that sweeps from `from` to `to`. */
  from: number;
  to: number;
  q?: number;
  gain: number;
  attack?: number;
  decay: number;
  room?: number;
}

interface Recipe {
  voices: Voice[];
  breaths?: Breath[];
}

const RECIPES: Record<SoundName, Recipe> = {
  // A soft, woody "tok": short, low in the mix, the sound heard most often.
  tap: {
    voices: [{ freq: A4, glideTo: Fs4, type: "sine", gain: 0.42, attack: 0.002, decay: 0.06, room: 0.08 }],
    breaths: [{ from: 2400, to: 1600, q: 1.2, gain: 0.05, attack: 0.001, decay: 0.018 }],
  },
  // Two rising glass notes.
  toggleOn: {
    voices: [
      { freq: Fs4, type: "sine", gain: 0.34, decay: 0.09, shimmer: 0.12, room: 0.15 },
      { at: 0.055, freq: A4, type: "sine", gain: 0.38, decay: 0.14, shimmer: 0.14, room: 0.2 },
    ],
  },
  // The same two notes, falling, a little darker.
  toggleOff: {
    voices: [
      { freq: A4, type: "sine", gain: 0.3, decay: 0.08, room: 0.12 },
      { at: 0.055, freq: E4, type: "sine", gain: 0.32, decay: 0.12, room: 0.15 },
    ],
  },
  // Air drawn in: a short rising breath with a faint tone under it.
  open: {
    voices: [{ freq: D5, glideTo: E5, type: "sine", gain: 0.14, attack: 0.03, decay: 0.12, room: 0.25 }],
    breaths: [{ from: 900, to: 3200, q: 2, gain: 0.16, attack: 0.04, decay: 0.1, room: 0.2 }],
  },
  // Air let out: the open breath in reverse, shorter.
  close: {
    voices: [{ freq: E5, glideTo: D5, type: "sine", gain: 0.1, attack: 0.01, decay: 0.09, room: 0.2 }],
    breaths: [{ from: 2800, to: 800, q: 2, gain: 0.13, attack: 0.01, decay: 0.09, room: 0.15 }],
  },
  // The message lifts off: a tone that rises an octave on a breath.
  send: {
    voices: [
      { freq: D4, glideTo: D5, type: "triangle", gain: 0.26, attack: 0.012, decay: 0.2, room: 0.25 },
      { at: 0.09, freq: A5, type: "sine", gain: 0.12, decay: 0.22, room: 0.4 },
    ],
    breaths: [{ from: 1200, to: 4200, q: 1.6, gain: 0.1, attack: 0.03, decay: 0.16, room: 0.3 }],
  },
  // A warm three-note bloom that resolves: the answer is ready.
  reply: {
    voices: [
      { freq: D5, type: "sine", gain: 0.3, attack: 0.008, decay: 0.55, shimmer: 0.08, room: 0.35 },
      { at: 0.07, freq: Fs5, type: "sine", gain: 0.24, attack: 0.008, decay: 0.6, room: 0.4 },
      { at: 0.14, freq: A5, type: "sine", gain: 0.2, attack: 0.01, decay: 0.75, shimmer: 0.06, room: 0.45 },
    ],
  },
  // A low light swelling up: the local model is being loaded into memory.
  wake: {
    voices: [
      { freq: D3, glideTo: A3, type: "sine", gain: 0.34, attack: 0.28, decay: 0.45, room: 0.3 },
      { at: 0.12, freq: A3, glideTo: D4, type: "triangle", gain: 0.12, attack: 0.3, decay: 0.4, room: 0.45 },
    ],
  },
  // One clear bell, not urgent.
  notify: {
    voices: [{ freq: B4, type: "sine", gain: 0.34, attack: 0.004, decay: 0.42, shimmer: 0.1, room: 0.35 }],
  },
  // Two low falling notes, muted rather than harsh.
  error: {
    voices: [
      { freq: E4, type: "triangle", gain: 0.32, attack: 0.006, decay: 0.12, room: 0.15 },
      { at: 0.1, freq: B4 / 2, type: "triangle", gain: 0.36, attack: 0.006, decay: 0.24, room: 0.2 },
    ],
  },
};

/**
 * One small synth. Create it lazily (browsers only allow audio after the
 * person has interacted with the page) and keep a single instance.
 */
export class SoundEngine {
  private readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly room: ConvolverNode;
  private readonly roomSend: GainNode;
  private noise: AudioBuffer | null = null;

  constructor(ctx: AudioContext = new AudioContext({ latencyHint: "interactive" })) {
    this.ctx = ctx;

    // A gentle low-pass on the master keeps every sound warm and removes
    // any edge from the glide and shimmer partials.
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 6500;
    tone.Q.value = 0.5;
    tone.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(tone);

    this.room = ctx.createConvolver();
    this.room.buffer = makeRoom(ctx);
    this.roomSend = ctx.createGain();
    this.roomSend.gain.value = 0.6;
    this.roomSend.connect(this.room);
    this.room.connect(this.master);
  }

  /** 0..1, mapped on a curve so the slider feels even to the ear. */
  setVolume(volume: number): void {
    const v = Math.min(1, Math.max(0, volume));
    this.master.gain.setTargetAtTime(v * v * HEADROOM, this.ctx.currentTime, 0.01);
  }

  play(name: SoundName, variation: Variation = NO_VARIATION): void {
    const ctx = this.ctx;
    if (ctx instanceof AudioContext && ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime + 0.005;
    const recipe = RECIPES[name];
    for (const v of recipe.voices) this.voice(now, v, variation);
    for (const b of recipe.breaths ?? []) this.breath(now, b);
  }

  /** Release the audio device (used by tests and when sounds are turned off). */
  close(): Promise<void> {
    return this.ctx.close();
  }

  private out(level: GainNode, room: number | undefined): void {
    level.connect(this.master);
    if (room) {
      const send = this.ctx.createGain();
      send.gain.value = room;
      level.connect(send);
      send.connect(this.roomSend);
    }
  }

  private voice(now: number, v: Voice, variation: Variation): void {
    const ctx = this.ctx;
    // The whole sound shifts together (pitch, level, glassiness), so it stays itself.
    const start = now + (v.at ?? 0) + (v.at ? variation.timing : 0);
    v = {
      ...v,
      freq: v.freq * variation.pitch,
      ...(v.glideTo ? { glideTo: v.glideTo * variation.pitch } : {}),
      gain: v.gain * variation.level,
      ...(v.shimmer ? { shimmer: v.shimmer * variation.brightness } : {}),
    };
    const attack = v.attack ?? 0.005;
    const end = start + attack + v.decay;

    const level = ctx.createGain();
    envelope(level.gain, start, attack, v.decay, v.gain);
    this.out(level, v.room);

    const partials: [number, number][] = [[1, 1]];
    if (v.shimmer) partials.push([3, v.shimmer]);
    for (const [ratio, amount] of partials) {
      const osc = ctx.createOscillator();
      osc.type = v.type ?? "sine";
      osc.frequency.setValueAtTime(v.freq * ratio, start);
      if (v.glideTo) {
        osc.frequency.exponentialRampToValueAtTime(v.glideTo * ratio, start + attack + v.decay * 0.7);
      }
      let node: AudioNode = osc;
      if (amount !== 1) {
        const g = ctx.createGain();
        g.gain.value = amount;
        osc.connect(g);
        node = g;
      }
      node.connect(level);
      osc.start(start);
      osc.stop(end + 0.05);
    }
  }

  private breath(now: number, b: Breath): void {
    const ctx = this.ctx;
    const start = now + (b.at ?? 0);
    const attack = b.attack ?? 0.01;
    const length = attack + b.decay;

    const src = ctx.createBufferSource();
    src.buffer = this.noise ??= makeNoise(ctx);
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = b.q ?? 1;
    band.frequency.setValueAtTime(b.from, start);
    band.frequency.exponentialRampToValueAtTime(b.to, start + length);

    const level = ctx.createGain();
    envelope(level.gain, start, attack, b.decay, b.gain);
    src.connect(band);
    band.connect(level);
    this.out(level, b.room);
    src.start(start);
    src.stop(start + length + 0.05);
  }
}

/**
 * How much one play differs from the recipe (v1.2.2). Kept small so every
 * sound is still recognisably itself: about a quarter of a semitone either
 * way, 1.5 dB of level, a little more or less glass, a few milliseconds
 * between the notes of a sound.
 */
export interface Variation {
  /** Frequency ratio, close to 1. */
  pitch: number;
  /** Level ratio, close to 1. */
  level: number;
  /** Multiplies the shimmer partial. */
  brightness: number;
  /** Seconds added to the offset of every note after the first. */
  timing: number;
}

export const NO_VARIATION: Variation = { pitch: 1, level: 1, brightness: 1, timing: 0 };

/** A fresh small variation. `random` returns [0, 1) (Math.random, or a fixed one in tests). */
export function randomVariation(random: () => number = Math.random): Variation {
  const around = (spread: number) => (random() * 2 - 1) * spread;
  return {
    pitch: 2 ** (around(25) / 1200), // +-25 cents
    level: 10 ** (around(1.5) / 20), // +-1.5 dB
    brightness: 1 + around(0.4),
    timing: around(0.006),
  };
}

/** Quick rise, then an exponential-feeling fall to silence. */
function envelope(param: AudioParam, start: number, attack: number, decay: number, peak: number): void {
  param.setValueAtTime(0, start);
  param.linearRampToValueAtTime(peak, start + attack);
  // setTargetAtTime approaches zero smoothly; a third of the decay as the
  // time constant leaves about -26 dB at the end, then a short fade to 0.
  param.setTargetAtTime(0, start + attack, decay / 3);
  param.setValueAtTime(param.value, start + attack + decay);
  param.linearRampToValueAtTime(0, start + attack + decay + 0.04);
}

/** Half a second of white noise, shared by every breath. */
function makeNoise(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** A small, soft room: 0.7s of stereo noise fading out, darker as it decays. */
function makeRoom(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 0.7);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // One-pole low-pass whose cutoff falls over time: bright start, dark tail.
      const k = 0.55 - 0.45 * t;
      smooth += k * (Math.random() * 2 - 1 - smooth);
      data[i] = smooth * Math.pow(1 - t, 3) * 0.5;
    }
  }
  return buffer;
}

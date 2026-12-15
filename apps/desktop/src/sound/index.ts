import { useEffect, useRef } from "react";

import type { SoundPreferences } from "../api/client";
import { randomVariation, SOUNDS, SoundEngine, type SoundName } from "./engine";

export { SOUNDS, type SoundName };

/**
 * When interface sounds may play, and the one engine that plays them.
 *
 * - Off, or volume 0: nothing plays and the audio device is released.
 * - Never while the window is hidden or minimised.
 * - The same sound can't repeat faster than it can be heard, and a burst of
 *   sounds is cut short, so holding a key or clicking fast never stacks up.
 * - Never on hover or while typing: only presses, toggles, dialogs and a few
 *   chat moments make a sound.
 */

/** Shortest gap between two plays of the same sound, in ms. */
const MIN_GAP: Record<SoundName, number> = {
  tap: 45,
  toggleOn: 60,
  toggleOff: 60,
  open: 120,
  close: 120,
  send: 250,
  reply: 400,
  wake: 1500,
  notify: 1000,
  error: 400,
};
/** At most this many sounds start within BURST_MS. */
const BURST = 3;
const BURST_MS = 150;

let settings: SoundPreferences = { enabled: false, volume: 0 };
/** Settings > Appearance > Advanced: each play differs a little (v1.2.2). */
let varied = true;

export function configureSoundVariation(on: boolean): void {
  varied = on;
}
let engine: SoundEngine | null = null;
const lastPlayed = new Map<SoundName, number>();
let recent: number[] = [];
/** When a dialog last made its sound: the press that opened or closed it stays quiet. */
let dialogSoundAt = -Infinity;

function audible(): boolean {
  return settings.enabled && settings.volume > 0;
}

/** Applies the saved setting. Turning sounds off frees the audio device. */
export function configureSound(next: SoundPreferences): void {
  settings = next;
  if (!audible()) {
    void engine?.close().catch(() => undefined);
    engine = null;
    return;
  }
  engine?.setVolume(next.volume / 100);
}

/** Plays one sound if the setting, the window and the throttle allow it. */
export function playSound(name: SoundName): void {
  if (!audible() || document.visibilityState === "hidden") return;
  const now = performance.now();
  if (now - (lastPlayed.get(name) ?? -Infinity) < MIN_GAP[name]) return;
  recent = recent.filter((t) => now - t < BURST_MS);
  if (recent.length >= BURST) return;
  recent.push(now);
  lastPlayed.set(name, now);
  try {
    if (!engine) {
      engine = new SoundEngine();
      engine.setVolume(settings.volume / 100);
    }
    engine.play(name, varied ? randomVariation() : undefined);
  } catch {
    // No audio device, or Web Audio unavailable: sounds are a nicety, stay quiet.
  }
}

const PRESSABLE =
  'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="link"]';

function soundFor(el: Element): SoundName | "none" | null {
  const marked = el.closest<HTMLElement>("[data-sound]");
  if (marked) return marked.dataset.sound as SoundName | "none";
  return null;
}

/** A press on anything clickable: its own `data-sound`, or a tap. */
function onClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const pressed = target.closest(PRESSABLE);
  if (!pressed || pressed.matches(":disabled, [aria-disabled='true']")) return;
  const sound = soundFor(pressed) ?? "tap";
  if (sound === "none") return;
  // Wait for the dialog observer, which runs first in the microtask queue
  // when this press opened or closed a dialog.
  queueMicrotask(() => {
    if (performance.now() - dialogSoundAt > 50) playSound(sound);
  });
}

/** Check boxes switch on and off; radio buttons tap. */
function onChange(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const marked = soundFor(input);
  if (marked === "none") return;
  if (input.type === "checkbox") playSound(input.checked ? "toggleOn" : "toggleOff");
  else if (input.type === "radio") playSound(marked ?? "tap");
}

/** Every <dialog> (palette, approvals, What's new) opens and closes with a breath. */
function watchDialogs(): MutationObserver {
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target;
      if (!(el instanceof HTMLDialogElement) || el.dataset.sound === "none") continue;
      const wasOpen = r.oldValue !== null;
      if (el.open !== wasOpen) {
        dialogSoundAt = performance.now();
        playSound(el.open ? "open" : "close");
      }
    }
  });
  observer.observe(document.body, { attributes: true, attributeFilter: ["open"], attributeOldValue: true, subtree: true });
  return observer;
}

/**
 * Applies the Sound setting and listens for presses, toggles and dialogs
 * across the whole window. Mount once, in App.
 */
export function useInterfaceSounds(preference: SoundPreferences | undefined): void {
  useEffect(() => {
    configureSound(preference ?? { enabled: false, volume: 0 });
  }, [preference]);

  useEffect(() => {
    document.addEventListener("click", onClick);
    document.addEventListener("change", onChange);
    const dialogs = watchDialogs();
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("change", onChange);
      dialogs.disconnect();
    };
  }, []);
}

/** Plays `name` each time `when` turns true (not on the first render). */
export function useSoundWhen(when: boolean, name: SoundName): void {
  const was = useRef(when);
  useEffect(() => {
    if (when && !was.current) playSound(name);
    was.current = when;
  }, [when, name]);
}

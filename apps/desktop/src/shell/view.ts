import { useEffect, useLayoutEffect, useRef } from "react";

import type { TextSize } from "../api/client";

/**
 * Text size and zoom (v1.2.1).
 *
 * Text size sets the root font size (`<html data-text-size>`, tokens.css),
 * which every `rem` in the interface follows. Zoom scales the whole window,
 * pictures included; the shell applies it natively (WebView2), so here we
 * only decide the next step and ask for it.
 */

export const TEXT_SIZES: readonly { id: TextSize; label: string }[] = [
  { id: "small", label: "Small" },
  { id: "default", label: "Default" },
  { id: "large", label: "Large" },
  { id: "larger", label: "Larger" },
];

/** Kept in step with ZOOM_STEPS in crates/api/src/view.rs. */
export const ZOOM_STEPS: readonly number[] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
export const ZOOM_DEFAULT = 100;
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 200;

/** The next zoom step up (+1) or down (-1) from `current`, which may sit between steps. */
export function stepZoom(current: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > current) ?? ZOOM_MAX;
  return ZOOM_STEPS.findLast((z) => z < current) ?? ZOOM_MIN;
}

export function useAppliedTextSize(size: TextSize | undefined): void {
  useEffect(() => {
    const root = document.documentElement;
    if (!size || size === "default") delete root.dataset.textSize;
    else root.dataset.textSize = size;
  }, [size]);
}

/** One mouse-wheel notch on Windows; touchpads send many small deltas that add up to it. */
const WHEEL_NOTCH = 100;
/** A pause this long starts a new gesture, so leftovers don't carry over. */
const WHEEL_GESTURE_MS = 300;

/**
 * Ctrl + mouse wheel, Ctrl + plus/minus and Ctrl+0 change the zoom.
 * `onZoom` gets the new percentage; it is not called when nothing changes.
 */
export function useZoomKeys(zoom: number | undefined, onZoom: (next: number) => void, enabled = true): void {
  const current = useRef(zoom ?? ZOOM_DEFAULT);
  const handler = useRef(onZoom);
  useLayoutEffect(() => {
    current.current = zoom ?? ZOOM_DEFAULT;
    handler.current = onZoom;
  }, [zoom, onZoom]);

  const ready = zoom !== undefined;

  // Listening from the moment the screen shows, so no early press is lost.
  useLayoutEffect(() => {
    if (!enabled || !ready) return;
    const go = (next: number) => {
      if (next === current.current) return;
      // Several presses can land before the next render: step from the newest value.
      current.current = next;
      handler.current(next);
    };

    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      // "=" is the plus key without Shift on most layouts; "+" with it or on the numpad.
      if (event.key === "=" || event.key === "+" || event.code === "NumpadAdd") {
        event.preventDefault();
        go(stepZoom(current.current, 1));
      } else if (event.key === "-" || event.code === "NumpadSubtract") {
        event.preventDefault();
        go(stepZoom(current.current, -1));
      } else if (!event.shiftKey && (event.key === "0" || event.code === "Numpad0")) {
        event.preventDefault();
        go(ZOOM_DEFAULT);
      }
    }

    let travel = 0;
    let lastWheel = 0;
    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey) return;
      // Stops the browser's own zoom (and touchpad pinch) from also acting.
      event.preventDefault();
      const now = event.timeStamp;
      if (now - lastWheel > WHEEL_GESTURE_MS) travel = 0;
      lastWheel = now;
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 33 : event.deltaY;
      travel += delta;
      if (Math.abs(travel) < WHEEL_NOTCH) return;
      // Wheel away from you (negative deltaY) zooms in, as in browsers.
      const direction = travel < 0 ? 1 : -1;
      travel = 0;
      go(stepZoom(current.current, direction));
    }

    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onWheel, { capture: true });
    };
  }, [enabled, ready]);
}

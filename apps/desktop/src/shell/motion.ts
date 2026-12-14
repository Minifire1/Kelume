import { useEffect } from "react";

import type { MotionPreference } from "../api/client";

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Applies the Motion setting to <html data-motion> as "full" or "reduced",
 * following the Windows "Animation effects" setting when "system". CSS
 * (tokens.css) and the living graphics read only this attribute.
 */
export function useAppliedMotion(preference: MotionPreference | undefined): void {
  useEffect(() => {
    const root = document.documentElement;
    if (preference === "full" || preference === "reduced") {
      root.dataset.motion = preference;
      return;
    }
    const media = window.matchMedia(REDUCE_QUERY);
    const apply = () => {
      root.dataset.motion = media.matches ? "reduced" : "full";
    };
    apply();
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
    };
  }, [preference]);
}

/** True when the interface should not animate (for script-driven motion such as canvases). */
export function motionReduced(): boolean {
  const applied = document.documentElement.dataset.motion;
  if (applied) return applied === "reduced";
  return window.matchMedia(REDUCE_QUERY).matches;
}

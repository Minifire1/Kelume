import { useCallback, useEffect, useRef, useState } from "react";

import { api, toUiError, type OllamaStatus } from "../api/client";

export interface OllamaCheck {
  /** The last answer, or null before the first one arrives. */
  status: OllamaStatus | null;
  checking: boolean;
  refresh: () => void;
}

/** How long after Ollama's unload time to look again, so the unload has happened. */
const AFTER_UNLOAD_MS = 2_000;
/** Unload times further off than this (keep_alive -1 means years) get no timer. */
const LONGEST_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * How long until the next look at Ollama (v1.2.5): just after the earliest
 * time it said it will unload a model, or null when there is none ahead.
 * Ollama writes times with nanoseconds; they are cut to milliseconds first.
 */
export function recheckDelay(unloadTimes: readonly string[], now: number = Date.now()): number | null {
  let earliest: number | null = null;
  for (const raw of unloadTimes) {
    const at = Date.parse(raw.replace(/(\.\d{3})\d+/, "$1"));
    if (Number.isNaN(at) || at <= now) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  if (earliest === null || earliest - now > LONGEST_WAIT_MS) return null;
  return earliest - now + AFTER_UNLOAD_MS;
}

/**
 * Asks the core whether Ollama is running. It checks on start, when the
 * address changes, when the window regains focus (the user may have just
 * started Ollama or pulled a model), on request, and (v1.2.5) once just
 * after Ollama's own unload time for a loaded model, so "in memory" never
 * goes stale. It never polls.
 */
export function useOllamaStatus(enabled: boolean, address: string | undefined): OllamaCheck {
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const latest = useRef(0);

  /** Fetches the status. Only sets state once the answer arrives. */
  const load = useCallback(() => {
    if (!enabled) return;
    const request = ++latest.current;
    api
      .ollamaStatus()
      .then((next) => {
        if (request === latest.current) setStatus(next);
      })
      .catch((e: unknown) => {
        if (request === latest.current) {
          setStatus({
            address: address ?? "",
            state: "error",
            version: null,
            models: [],
            loadedModels: [],
            unloadTimes: [],
            message: toUiError(e).message,
          });
        }
      })
      .finally(() => {
        if (request === latest.current) setChecking(false);
      });
  }, [enabled, address]);

  const refresh = useCallback(() => {
    setChecking(true);
    load();
  }, [load]);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener("focus", load);
    };
  }, [load]);

  // One look just after the next model unloads by itself; a new answer replaces the timer.
  useEffect(() => {
    const delay = recheckDelay(status?.unloadTimes ?? []);
    if (delay === null) return;
    const timer = window.setTimeout(load, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [status, load]);

    return { status, checking, refresh };
}

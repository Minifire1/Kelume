import { useCallback, useEffect, useRef, useState } from "react";

import { api, type ListName } from "../api/client";

/** How long a list waits after the last change before it saves its view. */
const SAVE_AFTER_MS = 400;

/**
 * Each list remembers its own sort, filters and folded groups (v1.3.3).
 * Starts from `fallback`, then takes what was saved last time; `read` turns
 * the saved JSON back into a view (pass a function defined outside the
 * component, so it stays the same), keeping only fields it understands, so a
 * view saved by another version never breaks the list. Changes are saved
 * shortly after the last one, and on the way out.
 */
export function useListMemory<T>(
  list: ListName,
  fallback: T,
  read: (saved: Record<string, unknown>) => T,
): [T, (next: T | ((current: T) => T)) => void] {
  const [view, setView] = useState<T>(fallback);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    api
      .listView(list)
      .then((raw) => {
        // A change made before the saved view arrived wins over it.
        if (!alive || raw === null || touched.current) return;
        try {
          const saved: unknown = JSON.parse(raw);
          if (saved && typeof saved === "object" && !Array.isArray(saved)) {
            setView(read(saved as Record<string, unknown>));
          }
        } catch {
          // An unreadable view is the same as none.
        }
      })
      .catch(() => undefined);
    const flush = () => {
      window.clearTimeout(timer.current);
      if (pending.current !== null) void api.setListView(list, pending.current).catch(() => undefined);
      pending.current = null;
    };
    return () => {
      alive = false;
      flush();
    };
  }, [list, read]);

  const change = useCallback(
    (next: T | ((current: T) => T)) => {
      touched.current = true;
      setView((current) => {
        const value = typeof next === "function" ? (next as (current: T) => T)(current) : next;
        pending.current = JSON.stringify(value);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          if (pending.current !== null) void api.setListView(list, pending.current).catch(() => undefined);
          pending.current = null;
        }, SAVE_AFTER_MS);
        return value;
      });
    },
    [list],
  );

  return [view, change];
}

/** Helpers for `read`: a field only if it has the expected shape. */
export const savedString = (v: unknown): string | null => (typeof v === "string" ? v : null);
export const savedStrings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
export function savedChoice<K extends string>(v: unknown, choices: readonly K[], fallback: K): K {
  return typeof v === "string" && (choices as readonly string[]).includes(v) ? (v as K) : fallback;
}

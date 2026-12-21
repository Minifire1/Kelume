import { useCallback, useMemo, useRef, useState } from "react";

/**
 * Picking several chats or notes in a list (v1.3.2). `order` is what the
 * list shows, top to bottom; Shift picks everything between the last pick
 * and this one. Ids that leave the list drop out of the selection.
 */
export function useSelection(order: readonly string[]) {
  const [active, setActive] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);

  const ids = useMemo(() => order.filter((id) => picked.has(id)), [order, picked]);

  const toggle = useCallback(
    (id: string, range = false) => {
      setActive(true);
      // Read the anchor now: the update below runs later, after it moved.
      const from = anchor.current === null ? -1 : order.indexOf(anchor.current);
      const to = order.indexOf(id);
      setPicked((current) => {
        const next = new Set(current);
        if (range && from >= 0 && to >= 0) {
          const [a, b] = from < to ? [from, to] : [to, from];
          for (const between of order.slice(a, b + 1)) next.add(between);
        } else if (!next.delete(id)) {
          next.add(id);
        }
        return next;
      });
      anchor.current = id;
    },
    [order],
  );

  const start = useCallback(() => {
    setActive(true);
  }, []);
  const stop = useCallback(() => {
    setActive(false);
    setPicked(new Set());
    anchor.current = null;
  }, []);
  const all = useCallback(() => {
    setPicked(new Set(order));
  }, [order]);
  const none = useCallback(() => {
    setPicked(new Set());
  }, []);

  return { active, ids, has: (id: string) => picked.has(id), toggle, start, stop, all, none };
}

export type Selection = ReturnType<typeof useSelection>;

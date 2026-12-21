import { useEffect, useState } from "react";

import { api, type TrashRetention } from "../api/client";

const DAY_MS = 86_400_000;

/** How long the trash keeps things; null until the core has said. */
export function useRetention(): TrashRetention | null {
  const [retention, setRetention] = useState<TrashRetention | null>(null);
  useEffect(() => {
    let alive = true;
    api.trashRetention().then(
      (r) => {
        if (alive) setRetention(r);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return retention;
}

/**
 * When an item in the trash will be deleted for good, as people read it:
 * "Deleted for good in 12 days" (or "tomorrow", "today").
 */
export function deletesIn(trashedAt: string, retention: TrashRetention, now: Date = new Date()): string {
  const start = Math.max(Date.parse(trashedAt), Date.parse(retention.countsFrom));
  if (Number.isNaN(start)) return "";
  const left = Math.ceil((start + retention.days * DAY_MS - now.getTime()) / DAY_MS);
  if (left <= 0) return "Deleted for good today";
  if (left === 1) return "Deleted for good tomorrow";
  return `Deleted for good in ${String(left)} days`;
}

/** The line at the top of each trash. */
export function retentionLine(retention: TrashRetention | null): string {
  const days = retention?.days ?? 30;
  return `Items here are deleted for good ${String(days)} days after they were moved to the trash.`;
}

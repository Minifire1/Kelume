import { useEffect, useState } from "react";

import { api, type ItemKind } from "../api/client";
import { announceChanged } from "./undo";

/** A chat or note in the trash, as Ctrl+K and Ctrl+O offer it (v1.3.5). */
export interface Deleted {
  kind: ItemKind;
  id: string;
  title: string;
  trashedAt: string;
}

/** Every chat and note in the trash, the most recently deleted first. */
export function useRecentlyDeleted(enabled: boolean): Deleted[] {
  const [items, setItems] = useState<Deleted[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([api.trashedConversations(), api.trashedNotes()]).then(
      ([chats, notes]) => {
        if (cancelled) return;
        const all: Deleted[] = [
          ...chats.map((c) => ({ kind: "chat" as const, id: c.id, title: c.title, trashedAt: c.trashedAt ?? "" })),
          ...notes.map((n) => ({ kind: "note" as const, id: n.id, title: n.title, trashedAt: n.trashedAt ?? "" })),
        ];
        setItems(all.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt)));
      },
      // Restoring is an extra here: the trash views report their own errors.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return items;
}

/** Takes the item out of the trash and tells the lists. */
export async function restoreDeleted(item: Deleted): Promise<void> {
  await api.restoreItems(item.kind, [item.id]);
  announceChanged(item.kind, [item.id]);
}

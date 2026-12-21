import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  AUDIT_CHANGED,
  api,
  toUiError,
  type ChatGroup,
  type ItemColor,
  type ItemKind,
  type ItemLabels,
  type TagInfo,
  type UiError,
} from "../api/client";

/** The six color marks, in the order the menu offers them. */
export const COLORS: ItemColor[] = ["red", "orange", "yellow", "green", "blue", "violet"];

export function colorName(color: ItemColor): string {
  return `${color.slice(0, 1).toUpperCase()}${color.slice(1)}`;
}

const keyOf = (kind: ItemKind, id: string) => `${kind}:${id}`;

interface LabelsValue {
  /** The labels of one chat or note, or null if it has none. */
  get: (kind: ItemKind, id: string) => ItemLabels | null;
  /** Every tag that is on at least one chat or note. */
  tags: TagInfo[];
  /** A tag's own color (v1.3.3), by name in any case. */
  tagColor: (name: string) => ItemColor | null;
  /** Named chat groups, by name (v1.3.3). */
  groups: ChatGroup[];
  error: UiError | null;
  pin: (kind: ItemKind, id: string, pinned: boolean) => Promise<boolean>;
  setColor: (kind: ItemKind, id: string, color: ItemColor | null) => Promise<boolean>;
  setTags: (kind: ItemKind, id: string, tags: string[]) => Promise<boolean>;
  /** Adds and removes tags on many items at once (v1.3.2). */
  tagMany: (kind: ItemKind, ids: string[], add: string[], remove: string[]) => Promise<boolean>;
  renameTag: (tagId: string, name: string) => Promise<boolean>;
  deleteTag: (tagId: string) => Promise<boolean>;
  setTagColor: (tagId: string, color: ItemColor | null) => Promise<boolean>;
  /** Makes a group and resolves with it, or null if it was refused. */
  createGroup: (name: string) => Promise<ChatGroup | null>;
  renameGroup: (groupId: string, name: string) => Promise<boolean>;
  deleteGroup: (groupId: string) => Promise<boolean>;
  /** Puts chats in a group, or out of their group with null. */
  moveToGroup: (ids: string[], groupId: string | null) => Promise<boolean>;
  refresh: () => void;
}

const none: LabelsValue = {
  get: () => null,
  tags: [],
  tagColor: () => null,
  groups: [],
  error: null,
  pin: () => Promise.resolve(false),
  setColor: () => Promise.resolve(false),
  setTags: () => Promise.resolve(false),
  tagMany: () => Promise.resolve(false),
  renameTag: () => Promise.resolve(false),
  deleteTag: () => Promise.resolve(false),
  setTagColor: () => Promise.resolve(false),
  createGroup: () => Promise.resolve(null),
  renameGroup: () => Promise.resolve(false),
  deleteGroup: () => Promise.resolve(false),
  moveToGroup: () => Promise.resolve(false),
  refresh: () => undefined,
};

const Context = createContext<LabelsValue>(none);

export function useLabels(): LabelsValue {
  return useContext(Context);
}

/**
 * Pins, color marks and tags (v1.3.0). Loads every label once, applies what
 * each change returns, and reloads after anything that is recorded in the
 * audit log (a delete may have removed an item's labels and its last tag).
 */
export function LabelsProvider({ children }: { children: ReactNode }) {
  const [byItem, setByItem] = useState<ReadonlyMap<string, ItemLabels>>(new Map());
  const [tags, setTags] = useState<TagInfo[]>([]);
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [error, setError] = useState<UiError | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const [all, list, grouped] = await Promise.all([api.labels(), api.tags(), api.chatGroups()]);
      if (!alive.current) return;
      setByItem(new Map(all.map((l) => [keyOf(l.kind, l.id), l])));
      setTags(list);
      setGroups(grouped);
    } catch {
      // Labels are optional: lists still work without them.
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the core, then sets state
    void load();
    const again = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void load(), 250);
    };
    window.addEventListener(AUDIT_CHANGED, again);
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      window.removeEventListener(AUDIT_CHANGED, again);
    };
  }, [load]);

  const apply = useCallback(
    async (run: () => Promise<ItemLabels | ItemLabels[]>): Promise<boolean> => {
      setError(null);
      try {
        const result = await run();
        const changed = Array.isArray(result) ? result : [result];
        setByItem((current) => {
          const map = new Map(current);
          for (const next of changed) {
            const empty = next.pinnedAt === null && next.color === null && next.tags.length === 0 && next.group === null;
            if (empty) map.delete(keyOf(next.kind, next.id));
            else map.set(keyOf(next.kind, next.id), next);
          }
          return map;
        });
        // Tag and group counts may have changed.
        void Promise.all([api.tags(), api.chatGroups()]).then(([list, grouped]) => {
          if (!alive.current) return;
          setTags(list);
          setGroups(grouped);
        });
        return true;
      } catch (e) {
        setError(toUiError(e));
        return false;
      }
    },
    [],
  );

  const tagChange = useCallback(
    async (run: () => Promise<TagInfo[]>): Promise<boolean> => {
      setError(null);
      try {
        setTags(await run());
        await load();
        return true;
      } catch (e) {
        setError(toUiError(e));
        return false;
      }
    },
    [load],
  );

  const groupChange = useCallback(
    async <T,>(run: () => Promise<T>, after: (result: T) => void): Promise<T | null> => {
      setError(null);
      try {
        const result = await run();
        after(result);
        return result;
      } catch (e) {
        setError(toUiError(e));
        return null;
      }
    },
    [],
  );

  const colorOfTag = useMemo(() => {
    const map = new Map(tags.flatMap((t) => (t.color ? [[t.name.toLowerCase(), t.color] as const] : [])));
    return (name: string) => map.get(name.toLowerCase()) ?? null;
  }, [tags]);

  const value = useMemo<LabelsValue>(
    () => ({
      get: (kind, id) => byItem.get(keyOf(kind, id)) ?? null,
      tags,
      tagColor: colorOfTag,
      groups,
      error,
      pin: (kind, id, pinned) => apply(() => api.setPinned(kind, id, pinned)),
      setColor: (kind, id, color) => apply(() => api.setColor(kind, id, color)),
      setTags: (kind, id, names) => apply(() => api.setTags(kind, id, names)),
      tagMany: (kind, ids, add, remove) => apply(() => api.tagItems(kind, ids, add, remove)),
      renameTag: (tagId, name) => tagChange(() => api.renameTag(tagId, name)),
      deleteTag: (tagId) => tagChange(() => api.deleteTag(tagId)),
      setTagColor: async (tagId, color) =>
        (await groupChange(() => api.setTagColor(tagId, color), setTags)) !== null,
      createGroup: (name) =>
        groupChange(
          () => api.createChatGroup(name),
          (created) => {
            setGroups((current) =>
              [...current, created].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
            );
          },
        ),
      renameGroup: async (groupId, name) =>
        (await groupChange(() => api.renameChatGroup(groupId, name), setGroups)) !== null,
      deleteGroup: async (groupId) => {
        const done = (await groupChange(() => api.deleteChatGroup(groupId), setGroups)) !== null;
        // Its chats left the group: reload their labels.
        if (done) await load();
        return done;
      },
      moveToGroup: (ids, groupId) => apply(() => api.setChatGroup(ids, groupId)),
      refresh: () => void load(),
    }),
    [byItem, tags, colorOfTag, groups, error, apply, tagChange, groupChange, load],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** What the filter above a list asks for. */
export interface LabelFilter {
  tag: string | null;
  color: ItemColor | null;
}

export const NO_FILTER: LabelFilter = { tag: null, color: null };

export const isFiltering = (f: LabelFilter) => f.tag !== null || f.color !== null;

/**
 * Keeps the items that match the filter, then puts pinned items first (most
 * recently pinned first). Everything else keeps its order.
 */
export function organize<T extends { id: string }>(
  items: T[],
  kind: ItemKind,
  get: LabelsValue["get"],
  filter: LabelFilter,
): { pinned: T[]; rest: T[] } {
  const wanted = filter.tag?.toLowerCase() ?? null;
  const pinned: { item: T; at: string }[] = [];
  const rest: T[] = [];
  for (const item of items) {
    const labels = get(kind, item.id);
    if (filter.color !== null && labels?.color !== filter.color) continue;
    if (wanted !== null && !labels?.tags.some((t) => t.toLowerCase() === wanted)) continue;
    if (labels?.pinnedAt) pinned.push({ item, at: labels.pinnedAt });
    else rest.push(item);
  }
  pinned.sort((a, b) => b.at.localeCompare(a.at));
  return { pinned: pinned.map((p) => p.item), rest };
}

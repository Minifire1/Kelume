import type { Conversation, ItemColor } from "../api/client";
import { COLORS } from "../organize/labels";
import { savedChoice, savedString, savedStrings } from "../organize/listMemory";

export type SortKey = "recent" | "oldest" | "title" | "model";
export type DateRange = "any" | "today" | "week" | "month";

export interface ListView {
  sort: SortKey;
  range: DateRange;
  /** `provider:model` as written by [`modelKey`], or "" for every model. */
  model: string;
}

export const DEFAULT_VIEW: ListView = {
  sort: "recent",
  range: "any",
  model: "",
};

export const SORT_LABELS: Record<SortKey, string> = {
  recent: "Newest first",
  oldest: "Oldest first",
  title: "Title A to Z",
  model: "Model",
};

export const RANGE_LABELS: Record<DateRange, string> = {
  any: "Any time",
  today: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
};

const DAY_MS = 86_400_000;

export function modelKey(c: Conversation): string {
  return c.model ? `${c.provider}:${c.model}` : "";
}

export function modelLabel(c: Conversation): string {
  if (!c.model) return "";
  return c.provider === "ollama" ? c.model : `${c.model} (cloud)`;
}

/** The models the conversations use, for the filter's choices. */
export function modelChoices(conversations: Conversation[]): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const c of conversations) {
    const key = modelKey(c);
    if (key) seen.set(key, modelLabel(c));
  }
  return [...seen].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
}

export function isFiltered(view: ListView): boolean {
  return view.range !== "any" || view.model !== "";
}

/** Applies the date and model filters, then the sort. Does not change the input. */
export function applyView(conversations: Conversation[], view: ListView, now: Date = new Date()): Conversation[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const since =
    view.range === "today"
      ? startOfToday
      : view.range === "week"
        ? now.getTime() - 7 * DAY_MS
        : view.range === "month"
          ? now.getTime() - 30 * DAY_MS
          : null;
  const kept = conversations.filter(
    (c) =>
      (since === null || new Date(c.updatedAt).getTime() >= since) && (view.model === "" || modelKey(c) === view.model),
  );
  const byDate = (a: Conversation, b: Conversation) => b.updatedAt.localeCompare(a.updatedAt);
  const sorted = [...kept];
  switch (view.sort) {
    case "recent":
      return sorted.sort(byDate);
    case "oldest":
      return sorted.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    case "title":
      return sorted.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || byDate(a, b));
    case "model":
      return sorted.sort((a, b) => modelLabel(a).localeCompare(modelLabel(b)) || byDate(a, b));
  }
}

/** Everything the chat list remembers between starts (v1.3.3). */
export interface ChatListState {
  view: ListView;
  /** The tag and color filter (organize/ListFilter). */
  tag: string | null;
  color: ItemColor | null;
  /** Chat groups folded shut, by id. */
  closed: string[];
}

export const DEFAULT_CHAT_LIST: ChatListState = { view: DEFAULT_VIEW, tag: null, color: null, closed: [] };

const SORTS = Object.keys(SORT_LABELS) as SortKey[];
const RANGES = Object.keys(RANGE_LABELS) as DateRange[];

/** A saved chat list state, keeping only what still makes sense. */
export function readChatList(saved: Record<string, unknown>): ChatListState {
  const view = (saved.view ?? {}) as Record<string, unknown>;
  return {
    view: {
      sort: savedChoice(view.sort, SORTS, DEFAULT_VIEW.sort),
      range: savedChoice(view.range, RANGES, DEFAULT_VIEW.range),
      model: savedString(view.model) ?? "",
    },
    tag: savedString(saved.tag),
    color: savedChoice<ItemColor | "">(saved.color, [...COLORS, ""], "") || null,
    closed: savedStrings(saved.closed),
  };
}

/** The part of the chat list's state a smart list keeps (v1.3.4), as JSON written one way only. */
export function chatSmartFilter(state: ChatListState): string {
  return JSON.stringify({ view: state.view, tag: state.tag, color: state.color });
}

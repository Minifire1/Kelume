import type { Conversation } from "../api/client";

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
export function modelChoices(
  conversations: Conversation[],
): { key: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const c of conversations) {
    const key = modelKey(c);
    if (key) seen.set(key, modelLabel(c));
  }
  return [...seen]
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function isFiltered(view: ListView): boolean {
  return view.range !== "any" || view.model !== "";
}

/** Applies the date and model filters, then the sort. Does not change the input. */
export function applyView(
  conversations: Conversation[],
  view: ListView,
  now: Date = new Date(),
): Conversation[] {
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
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
      (since === null || new Date(c.updatedAt).getTime() >= since) &&
      (view.model === "" || modelKey(c) === view.model),
  );
  const byDate = (a: Conversation, b: Conversation) =>
    b.updatedAt.localeCompare(a.updatedAt);
  const sorted = [...kept];
  switch (view.sort) {
    case "recent":
      return sorted.sort(byDate);
    case "oldest":
      return sorted.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    case "title":
      return sorted.sort(
        (a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
          byDate(a, b),
      );
    case "model":
      return sorted.sort(
        (a, b) => modelLabel(a).localeCompare(modelLabel(b)) || byDate(a, b),
      );
  }
}

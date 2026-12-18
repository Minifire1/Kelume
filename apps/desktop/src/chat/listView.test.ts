import { describe, expect, it } from "vitest";

import type { Conversation } from "../api/client";
import { DEFAULT_VIEW, applyView, modelChoices } from "./listView";

const now = new Date(2026, 11, 18, 15, 0);
const day = (daysAgo: number, hour = 10) =>
  new Date(2026, 11, 18 - daysAgo, hour).toISOString();
const chat = (
  id: string,
  title: string,
  model: string | null,
  provider: string,
  updatedAt: string,
): Conversation => ({
  id,
  title,
  model,
  provider,
  createdAt: updatedAt,
  updatedAt,
});

const all = [
  chat("a", "Zebra facts", "qwen3:8b", "ollama", day(0)),
  chat("b", "apple pie", "claude-opus-5-5", "anthropic", day(3)),
  chat("c", "Mango", "qwen3:8b", "ollama", day(20)),
  chat("d", "Old thing", null, "ollama", day(90)),
];
const ids = (list: Conversation[]) => list.map((c) => c.id).join("");

describe("conversation list view", () => {
  it("sorts by date, title (ignoring case) and model", () => {
    expect(ids(applyView(all, DEFAULT_VIEW, now))).toBe("abcd");
    expect(ids(applyView(all, { ...DEFAULT_VIEW, sort: "oldest" }, now))).toBe(
      "dcba",
    );
    expect(ids(applyView(all, { ...DEFAULT_VIEW, sort: "title" }, now))).toBe(
      "bcda",
    );
    expect(ids(applyView(all, { ...DEFAULT_VIEW, sort: "model" }, now))).toBe(
      "dbac",
    );
  });

  it("filters by date range, starting at midnight for today", () => {
    expect(ids(applyView(all, { ...DEFAULT_VIEW, range: "today" }, now))).toBe(
      "a",
    );
    expect(ids(applyView(all, { ...DEFAULT_VIEW, range: "week" }, now))).toBe(
      "ab",
    );
    expect(ids(applyView(all, { ...DEFAULT_VIEW, range: "month" }, now))).toBe(
      "abc",
    );
  });

  it("filters by model, telling a local model from a cloud one", () => {
    expect(
      ids(applyView(all, { ...DEFAULT_VIEW, model: "ollama:qwen3:8b" }, now)),
    ).toBe("ac");
    expect(
      ids(
        applyView(
          all,
          { ...DEFAULT_VIEW, model: "anthropic:claude-opus-5-5" },
          now,
        ),
      ),
    ).toBe("b");
    expect(modelChoices(all).map((m) => m.label)).toEqual([
      "claude-opus-5-5 (cloud)",
      "qwen3:8b",
    ]);
  });

  it("combines the filters and leaves the input alone", () => {
    const copy = [...all];
    expect(
      ids(
        applyView(
          all,
          { sort: "title", range: "month", model: "ollama:qwen3:8b" },
          now,
        ),
      ),
    ).toBe("ca");
    expect(all).toEqual(copy);
  });
});

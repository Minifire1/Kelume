import { describe, expect, it } from "vitest";

import { matchScore, rankByName } from "./match";

describe("matchScore", () => {
  it("needs every typed word", () => {
    expect(matchScore("garden plan", "Garden plan 2027")).not.toBeNull();
    expect(matchScore("garden zebra", "Garden plan 2027")).toBeNull();
  });

  it("ignores case and accents", () => {
    expect(matchScore("cafe", "Café notes")).not.toBeNull();
    expect(matchScore("CAFÉ", "cafe notes")).not.toBeNull();
  });

  it("puts the start of a word above the middle of one", () => {
    const start = matchScore("set", "Settings") ?? 0;
    const middle = matchScore("set", "Reset zoom") ?? 0;
    expect(start).toBeGreaterThan(middle);
  });

  it("treats an empty query as matching everything", () => {
    expect(matchScore("  ", "anything")).toBe(0);
  });

  it("does not choke on characters that mean something in a pattern", () => {
    expect(matchScore("(a+", "What is (a+b)?")).not.toBeNull();
  });
});

describe("rankByName", () => {
  const items = [
    { id: 1, names: ["Reset zoom"] },
    { id: 2, names: ["Go to Settings", "preferences"] },
    { id: 3, names: ["New note"] },
  ];

  it("lists matches best first and drops the rest", () => {
    expect(rankByName(items, "set", (i) => i.names).map((i) => i.id)).toEqual([2, 1]);
  });

  it("matches on any of an item's names", () => {
    expect(rankByName(items, "prefer", (i) => i.names).map((i) => i.id)).toEqual([2]);
  });

  it("keeps the given order when scores tie", () => {
    const same = [{ n: "Note b" }, { n: "Note a" }];
    expect(rankByName(same, "note", (i) => [i.n]).map((i) => i.n)).toEqual(["Note b", "Note a"]);
  });
});

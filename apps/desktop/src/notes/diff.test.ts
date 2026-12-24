import { describe, expect, it } from "vitest";

import { diffText, type DiffRow } from "./diff";

function read(rows: DiffRow[]): string[] {
  return rows.map((row) => {
    if (row.kind === "skipped") return `… ${String(row.rows.length)}`;
    const sign = { same: " ", added: "+", removed: "-" }[row.kind];
    return sign + row.parts.map((p) => (p.changed ? `«${p.text}»` : p.text)).join("");
  });
}

describe("what changed between two versions", () => {
  it("marks the changed words of a line and folds what stayed", () => {
    const before = ["# Plan", "a", "b", "c", "d", "e", "Meet Ada on Monday", "f"].join("\n");
    const after = ["# Plan", "a", "b", "c", "d", "e", "Meet Ada on Friday", "f", "g"].join("\n");
    expect(read(diffText(before, after))).toEqual([
      "… 4",
      " d",
      " e",
      "-Meet Ada on «Monday»",
      "+Meet Ada on «Friday»",
      " f",
      "+g",
    ]);
  });

  it("shows lines with little in common whole", () => {
    expect(read(diffText("Buy milk", "Call the bank about the loan"))).toEqual([
      "-Buy milk",
      "+Call the bank about the loan",
    ]);
  });

  it("handles empty texts and ignores blank lines at the end", () => {
    expect(diffText("same\n\n", "same")).toEqual([]);
    expect(read(diffText("", "one\ntwo"))).toEqual(["+one", "+two"]);
    expect(read(diffText("one", ""))).toEqual(["-one"]);
  });

  it("reads images as words and the editor's empty line as empty", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(read(diffText("a\n\n&nbsp;", `a\n\n![map](kelume-image:${id})`))).toEqual([" a", "+", "+[image 012345: map]"]);
  });

  it("still answers for two long texts with nothing in common", () => {
    const text = (word: string) => Array.from({ length: 6000 }, (_, i) => `${word} ${String(i)}`).join("\n");
    const start = performance.now();
    expect(diffText(text("left"), text("right")).length).toBe(12000);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

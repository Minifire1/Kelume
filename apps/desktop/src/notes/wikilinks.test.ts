import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { noteExtensions, noteMarkdown } from "./extensions";
import { countWords, findLinks, renameLinks, resolveTarget, titleIndex, unescapeLinks, wordSummary } from "./wikilinks";

const targets = (text: string) => findLinks(text).map((l) => l.target);

describe("wikilinks", () => {
  it("reads links the way the core does", () => {
    expect(targets("[[Trip]], [[ Trip | the plan ]], [[Trip#Day 1]], [[Plan [draft]]] and [[[Odd]]")).toEqual([
      "Trip",
      "Trip",
      "Trip#Day 1",
      "Plan [draft]",
      "Odd",
    ]);
    const text = "[[Trip]] [[Trip| the trip ]] [[a|a]]";
    expect(findLinks(text).map((l) => text.slice(l.shownFrom, l.shownTo))).toEqual(["Trip", "the trip", "a"]);
    expect(targets("[[]] [[ ]] [Trip] [[a [[b]]")).toEqual(["b"]);
  });

  it("means the oldest note with a title, which may hold a #", () => {
    const n = (id: string, title: string, createdAt: string) => ({ id, title, createdAt });
    const index = titleIndex([n("new", "Trip", "2"), n("old", "trip", "1"), n("c", "C# notes", "1")]);
    expect(resolveTarget(index, "TRIP#Day 1")?.id).toBe("old");
    expect(resolveTarget(index, "c#  notes")?.id).toBe("c");
    expect(resolveTarget(index, "Nope")).toBeUndefined();
  });

  it("keeps links as links through the rich editor", () => {
    const samples = [
      "See [[Trip]] and [[Trip|the plan]].",
      "- [[foo_bar_baz]]\n- [[*stars*]] [[A & <b>]]",
      "## [[C# notes#Setup]]\n\n> [[Plan [draft]]]",
      "`[[code]]`\n\n```\n\\[\\[kept\\]\\]\n```",
    ];
    for (const markdown of samples) {
      const editor = new Editor({ extensions: noteExtensions(), content: markdown, contentType: "markdown" });
      expect(noteMarkdown(editor)).toBe(markdown);
      editor.destroy();
    }
  });

  it("saves a link typed into the rich editor without backslashes", () => {
    const editor = new Editor({ extensions: noteExtensions(), content: "", contentType: "markdown" });
    editor.view.dispatch(editor.state.tr.insertText("see [[my_trip]] now"));
    expect(noteMarkdown(editor)).toBe("see [[my_trip]] now");
    editor.destroy();
  });

  it("repairs links saved with backslashes, outside code", () => {
    expect(unescapeLinks("\\[\\[a\\_b\\]\\] `\\[\\[x\\]\\]`")).toBe("[[a_b]] `\\[\\[x\\]\\]`");
  });

  it("renames a note's links to itself", () => {
    expect(renameLinks("[[trip]] [[Trip#Day|go]] [[Trips]] `[[Trip]]`", "Trip", "Turin")).toBe(
      "[[Turin]] [[Turin#Day|go]] [[Trips]] `[[Trip]]`",
    );
    expect(renameLinks("[[ Plan [draft] |x]]", "plan [draft]", "Plan")).toBe("[[ Plan |x]]");
  });

  it("counts the words a reader reads", () => {
    expect(countWords("# A title\n\n1. **one** two\n- [three](http://x.example/a/b) [[Far note|four]] — ...")).toBe(6);
    expect(countWords("a &amp; b\n\n&nbsp;")).toBe(2);
    expect(wordSummary("")).toBe("0 words");
    expect(wordSummary("Hi")).toBe("1 word · 1 min read");
    expect(wordSummary("word ".repeat(461))).toBe("461 words · 3 min read");
  });
});

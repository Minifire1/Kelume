/**
 * Quick tag (v1.3.3): #tags typed at the end of a chat message or a note
 * title become tags and leave the text. "Explain sourdough #cooking #bread"
 * sends "Explain sourdough" and tags the chat #cooking and #bread.
 *
 * Only the end of the text counts, so a # in the middle of a sentence stays
 * as written. A number alone ("issue #42") is not a tag, nothing inside a
 * code block is read, and text that would be left empty is kept as it is.
 */

/** Same characters the core accepts in a tag name, at most 32 of them. */
const TAG = /^#([\p{L}\p{N}_-]{1,32})$/u;

export interface QuickTags {
  /** The text without the tags (unchanged when there are none). */
  text: string;
  /** Tag names, without "#", in the order typed, each once. */
  tags: string[];
}

export function splitQuickTags(input: string): QuickTags {
  const none = { text: input, tags: [] };
  const trimmed = input.trimEnd();
  // Inside an open code block, or right after one, the end is code.
  const fences = trimmed.match(/^\s*(```|~~~)/gm)?.length ?? 0;
  if (fences % 2 === 1 || /(```|~~~)\s*$/.test(trimmed)) return none;
  const lines = trimmed.split("\n");
  const last = lines[lines.length - 1] ?? "";
  const words = last.split(/[ \t]+/);
  const found: string[] = [];
  while (words.length > 0) {
    const match = TAG.exec(words[words.length - 1] ?? "");
    if (!match?.[1] || /^\p{N}+$/u.test(match[1])) break;
    found.unshift(match[1]);
    words.pop();
  }
  if (found.length === 0) return none;
  const text = [...lines.slice(0, -1), words.join(" ")].join("\n").trimEnd();
  if (text.trim() === "") return none;
  const tags = found.filter((t, i) => found.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
  return { text, tags };
}

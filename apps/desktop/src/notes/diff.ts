import { diffLines, diffWordsWithSpace } from "diff";

/** A piece of a line; `changed` marks the words that differ within it. */
export interface DiffPart {
  text: string;
  changed: boolean;
}

export type DiffRow =
  | { kind: "same" | "added" | "removed"; parts: DiffPart[] }
  /** Unchanged lines left out between changes. */
  | { kind: "skipped"; rows: DiffRow[] };

/** Unchanged lines kept around each change. */
const CONTEXT = 2;
/** Beyond this many changed lines, stop looking for the smallest difference. */
const MAX_EDITS = 4000;
/** Lines longer than this are compared whole, not word by word. */
const MAX_WORDS_LINE = 4000;

function lines(text: string): string[] {
  return text.replace(/\n$/, "").split("\n");
}

function whole(line: string): DiffPart[] {
  return [{ text: line, changed: false }];
}

/** Marks what differs between a line and the one that replaced it. */
function words(before: string, after: string): { removed: DiffPart[]; added: DiffPart[] } | null {
  if (before.length > MAX_WORDS_LINE || after.length > MAX_WORDS_LINE) return null;
  const parts = diffWordsWithSpace(before, after);
  const same = parts.filter((p) => !p.added && !p.removed).reduce((n, p) => n + p.value.trim().length, 0);
  // Two lines with little in common are easier to read whole.
  if (same * 3 < Math.max(before.length, after.length)) return null;
  const side = (skip: "added" | "removed") =>
    parts.filter((p) => !p[skip]).map((p) => ({ text: p.value, changed: p.added || p.removed }));
  return { removed: side("added"), added: side("removed") };
}

/**
 * What changed between two Markdown texts, line by line, with the changed
 * words marked. Images read as their description, and the editor's mark for
 * an empty line as an empty line.
 */
export function diffText(before: string, after: string): DiffRow[] {
  const readable = (text: string) =>
    text
      .replace(/!\[([^\]\n]*)\]\(kelume-image:([0-9a-f]{6})[0-9a-f]*[^)\n]*\)/g, (_, alt: string, id: string) =>
        alt.trim() ? `[image ${id}: ${alt.trim()}]` : `[image ${id}]`,
      )
      .replace(/^&nbsp;$/gm, "")
      .trimEnd();
  const [from, to] = [readable(before), readable(after)];
  if (from === to) return [];
  const changes = diffLines(from && `${from}\n`, to && `${to}\n`, { maxEditLength: MAX_EDITS }) ?? [
    { value: from, removed: true, added: false },
    { value: to, removed: false, added: true },
  ];

  const rows: DiffRow[] = [];
  changes.forEach((change, i) => {
    if (!change.value) return;
    if (change.removed) {
      const next = changes[i + 1];
      const old = lines(change.value);
      const fresh = next?.added ? lines(next.value) : [];
      const pairs = old.length === fresh.length ? old.map((line, n) => words(line, fresh[n] ?? "")) : [];
      old.forEach((line, n) => rows.push({ kind: "removed", parts: pairs[n]?.removed ?? whole(line) }));
      fresh.forEach((line, n) => rows.push({ kind: "added", parts: pairs[n]?.added ?? whole(line) }));
    } else if (change.added) {
      if (!changes[i - 1]?.removed) for (const line of lines(change.value)) rows.push({ kind: "added", parts: whole(line) });
    } else {
      const same = lines(change.value).map((line): DiffRow => ({ kind: "same", parts: whole(line) }));
      const head = i === 0 ? 0 : CONTEXT;
      const tail = i === changes.length - 1 ? 0 : CONTEXT;
      // Folding a single line would save nothing.
      if (same.length <= head + tail + 1) rows.push(...same);
      else {
        rows.push(...same.slice(0, head));
        rows.push({ kind: "skipped", rows: same.slice(head, same.length - tail) });
        rows.push(...same.slice(same.length - tail));
      }
    }
  });
  return rows;
}

/**
 * `[[wikilinks]]` as the editor sees them (v1.4.0): `[[Title]]`,
 * `[[Title|shown text]]` and `[[Title#Heading]]`. The rules match
 * `crates/knowledge/src/links.rs`, which finds the linked mentions and
 * updates links after a rename.
 */
export interface WikiLink {
  from: number;
  to: number;
  /** The note it names (with `#Heading`, if written). */
  target: string;
  /** What a reader sees: the text after `|`, or else the target. */
  shownFrom: number;
  shownTo: number;
}

/** Every link in one line or block of plain text. */
export function findLinks(text: string): WikiLink[] {
  const pattern = /\[\[((?:(?!\[\[|\]\]).)+(?:\](?=\]\]))?)\]\]/g;
  const links: WikiLink[] = [];
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const content = m[1] ?? "";
    // `[[[Trip]]`: the link starts at the inner two brackets.
    if (content.startsWith("[") && !content.includes("]")) {
      pattern.lastIndex = m.index + 1;
      continue;
    }
    const target = (content.split("|")[0] ?? "").trim();
    if (!target) continue;
    const alias = content.includes("|") ? content.slice(content.indexOf("|") + 1) : "";
    const shown = alias.trim() || target;
    const start = m.index + 2 + (alias.trim() ? content.length - alias.length : 0);
    const shownFrom = text.indexOf(shown, start);
    links.push({ from: m.index, to: m.index + m[0].length, target, shownFrom, shownTo: shownFrom + shown.length });
  }
  return links;
}

/** Titles are compared without case and with runs of spaces as one. */
export function titleKey(title: string): string {
  return title.trim().split(/\s+/).join(" ").toLowerCase();
}

interface Titled {
  id: string;
  title: string;
  createdAt: string;
}

/** Which note each title means: of several with one title, the oldest. */
export function titleIndex<T extends Titled>(notes: T[]): Map<string, T> {
  const index = new Map<string, T>();
  for (const n of [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    const key = titleKey(n.title);
    if (!index.has(key)) index.set(key, n);
  }
  return index;
}

/** The note a target means; a title may hold a `#`, so the whole target is tried first. */
export function resolveTarget<T>(index: Map<string, T>, target: string): T | undefined {
  for (let name = target; ; name = name.slice(0, name.lastIndexOf("#"))) {
    const found = index.get(titleKey(name));
    if (found !== undefined) return found;
    if (!name.includes("#")) return undefined;
  }
}

/** Markdown code, kept as it is by the functions below. */
const CODE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/;

export function outsideCode(markdown: string, change: (part: string) => string): string {
  return markdown
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : change(part)))
    .join("");
}

/**
 * The rich editor writes brackets as `\[\[Trip\]\]`; a link is saved as
 * `[[Trip]]`, so Obsidian and the core read it as one.
 */
export function unescapeLinks(markdown: string): string {
  return outsideCode(markdown, (part) =>
    part.replace(/\\\[\\\[((?:(?!\\\]\\\]|\\\[\\\[).)+?(?:\\\](?=\\\]\\\]))?)\\\]\\\]/g, (_, inner: string) => {
      const plain = inner
        .replace(/\\([!-/:-@[-`{-~])/g, "$1")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      return `[[${plain}]]`;
    }),
  );
}

/** Gives a note's links to itself its new title. */
export function renameLinks(markdown: string, oldTitle: string, newTitle: string): string {
  const old = titleKey(oldTitle);
  return outsideCode(markdown, (part) => {
    let out = "";
    let done = 0;
    for (const link of findLinks(part)) {
      const { target } = link;
      const name = titleKey(target) === old ? target : target.slice(0, Math.max(target.indexOf("#"), 0));
      if (titleKey(name) !== old) continue;
      const at = part.indexOf(target, link.from + 2);
      out += part.slice(done, at) + newTitle;
      done = at + name.trimEnd().length;
    }
    return out + part.slice(done);
  });
}

/** Words a reader reads: marks, link addresses and list numbers do not count. */
export function countWords(markdown: string): number {
  return markdown
    .replace(/\[\[(?:[^\]\n|]*\|)?([^\]\n]*)\]\]/g, "$1")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/\]\([^)\n]*\)/g, "]")
    .replace(/^\s*(?:```|~~~).*$/gm, " ")
    .replace(/^\s*\d+[.)]\s/gm, " ")
    // The rich editor saves an empty line as &nbsp; and "&" as &amp;.
    .replace(/&(?:nbsp|amp|lt|gt);/g, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

const WORDS_PER_MINUTE = 230;

/** "1 word · 1 min read", or just "0 words" for an empty note. */
export function wordSummary(markdown: string): string {
  const words = countWords(markdown);
  const count = `${words.toLocaleString("en-US")} ${words === 1 ? "word" : "words"}`;
  return words === 0 ? count : `${count} · ${String(Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)))} min read`;
}

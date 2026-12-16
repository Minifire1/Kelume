/**
 * Name matching for the command palette and the quick switcher (v1.2.3).
 *
 * Every typed word must appear in the text, case and accents ignored. A
 * word that starts a word in the text counts more than one found inside a
 * word, and the whole query at the very start counts most, so "set" puts
 * "Settings" above "Reset zoom". Returns null when something is missing.
 */
export function matchScore(query: string, text: string): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const hay = fold(text);
  let score = 0;
  for (const word of words) {
    const at = hay.indexOf(word);
    if (at < 0) return null;
    const startsWord = new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}`, "u").test(hay);
    score += startsWord ? 10 : 3;
    // Earlier matches rank a little higher; capped so long texts still match.
    score += Math.max(0, 3 - at / 10);
  }
  if (hay.startsWith(words.join(" "))) score += 8;
  return score;
}

/** Items that match, best first; ties keep their given order (e.g. most recent first). */
export function rankByName<T>(items: readonly T[], query: string, names: (item: T) => string[]): T[] {
  return items
    .map((item, index) => {
      const scores = names(item)
        .map((name) => matchScore(query, name))
        .filter((s): s is number => s !== null);
      return { item, index, score: scores.length ? Math.max(...scores) : null };
    })
    .filter((r): r is { item: T; index: number; score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((r) => r.item);
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

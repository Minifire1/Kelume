import type { ItemLabels } from "../api/client";
import { colorName } from "./labels";

/**
 * The small marks shown in a list row: a colored square before the title
 * and the tags under it. Color is never the only cue: the square has a text
 * name for screen readers, and the menu names every color.
 */
export function ColorMark({ labels }: { labels: ItemLabels | null }) {
  if (!labels?.color) return null;
  return (
    <span className="mark" data-color={labels.color} role="img" aria-label={`${colorName(labels.color)} mark`} />
  );
}

export function TagLine({ labels }: { labels: ItemLabels | null }) {
  if (!labels || labels.tags.length === 0) return null;
  return (
    <span className="tag-line mono">
      {labels.tags.map((t) => (
        <span key={t}>#{t}</span>
      ))}
    </span>
  );
}

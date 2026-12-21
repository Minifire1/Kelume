import type { ItemColor, ItemLabels } from "../api/client";
import { colorName, useLabels } from "./labels";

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

/** The tags under a title; a tag with its own color (v1.3.3) gets a small mark of it. */
export function TagLine({ labels }: { labels: ItemLabels | null }) {
  if (!labels || labels.tags.length === 0) return null;
  return (
    <span className="tag-line mono">
      {labels.tags.map((t) => (
        <TagText key={t} name={t} />
      ))}
    </span>
  );
}

export function TagText({ name }: { name: string }) {
  return <span className="tag-text">{tagLabel(name, useLabels().tagColor(name))}</span>;
}

/** "#name", after a small mark of the tag's color if it has one. */
export function tagLabel(name: string, color: ItemColor | null) {
  return (
    <>
      {color && <span className="mark tag-mark" data-color={color} role="img" aria-label={`${colorName(color)} tag`} />}
      #{name}
    </>
  );
}

import type { ItemKind } from "../api/client";
import { COLORS, colorName, isFiltering, NO_FILTER, useLabels, type LabelFilter } from "./labels";

interface Props {
  kind: ItemKind;
  filter: LabelFilter;
  onChange: (filter: LabelFilter) => void;
  /** Ids of the items in the list, to offer only colors in use here. */
  ids: string[];
}

/**
 * One line under a list's search box (v1.3.0): show only items with a tag,
 * or only items with a color mark. Hidden until something is tagged or
 * colored, so a list with no labels looks as it always did.
 */
export function ListFilter({ kind, filter, onChange, ids }: Props) {
  const labels = useLabels();
  const tags = labels.tags.filter((t) => (kind === "chat" ? t.chats : t.notes) > 0);
  const used = new Set(ids.flatMap((id) => labels.get(kind, id)?.color ?? []));
  if (tags.length === 0 && used.size === 0 && !isFiltering(filter)) return null;
  const word = kind === "chat" ? "chats" : "notes";

  return (
    <div className="list-filter" role="group" aria-label={`Filter ${word}`}>
      {tags.length > 0 && (
        <select
          className="field"
          aria-label={`Show ${word} with tag`}
          value={filter.tag ?? ""}
          onChange={(e) => {
            onChange({ ...filter, tag: e.target.value || null });
          }}
        >
          <option value="">All tags</option>
          {tags.map((t) => (
            <option key={t.id} value={t.name}>
              #{t.name} ({kind === "chat" ? t.chats : t.notes})
            </option>
          ))}
        </select>
      )}
      {COLORS.filter((c) => used.has(c) || filter.color === c).map((c) => (
        <button
          key={c}
          type="button"
          className="swatch"
          data-color={c}
          aria-label={`Show only ${colorName(c).toLowerCase()} ${word}`}
          aria-pressed={filter.color === c}
          onClick={() => {
            onChange({ ...filter, color: filter.color === c ? null : c });
          }}
        />
      ))}
      {isFiltering(filter) && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            onChange(NO_FILTER);
          }}
        >
          clear
        </button>
      )}
    </div>
  );
}

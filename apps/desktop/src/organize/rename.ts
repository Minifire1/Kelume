import type { ItemTitle } from "../api/client";

/** How several titles can be changed at once (v1.3.5). */
export type RenameRule =
  | { mode: "prefix" | "suffix"; text: string }
  | { mode: "replace"; find: string; text: string }
  | { mode: "number"; text: string };

/**
 * The new titles for the items (in the order given, which is the list's),
 * leaving out the ones the rule does not change. Spaces around a title go,
 * as the core would trim them.
 */
export function renamed(items: ItemTitle[], rule: RenameRule): ItemTitle[] {
  return items.flatMap((item, i) => {
    let title = item.title;
    if (rule.mode === "prefix") title = `${rule.text}${title}`;
    else if (rule.mode === "suffix") title = `${title}${rule.text}`;
    else if (rule.mode === "replace") {
      if (!rule.find) return [];
      title = title.replaceAll(rule.find, () => rule.text);
    } else if (rule.text.trim()) title = `${rule.text.trim()} ${String(i + 1)}`;
    title = title.trim();
    return title === item.title ? [] : [{ id: item.id, title }];
  });
}

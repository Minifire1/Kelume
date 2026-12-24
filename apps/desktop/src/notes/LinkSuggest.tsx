import { useEditorState, type Editor } from "@tiptap/react";
import { useImperativeHandle, useState, type Ref } from "react";

import type { NoteSummary } from "../api/client";
import { titleKey } from "./wikilinks";

export interface LinkSuggestHandle {
  /** Takes the arrows, Enter, Tab and Esc while the list is open. */
  onKey: (key: string) => boolean;
}

const MAX = 8;
/** The list's width and greatest height in CSS, in pixels. */
const WIDTH = 280;
const HEIGHT = 260;

/**
 * Note titles offered while typing `[[`. Picking one writes the whole link.
 */
export function LinkSuggest({
  editor,
  notes,
  ref,
}: {
  editor: Editor;
  notes: NoteSummary[];
  ref: Ref<LinkSuggestHandle>;
}) {
  // What has been typed after `[[`, read from the text before the cursor.
  const typed = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { selection } = e.state;
      const { $from } = selection;
      if (!e.isFocused || !selection.empty || $from.parent.type.spec.code || $from.marks().some((m) => m.type.spec.code)) return null;
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\u0000");
      // Inside a finished link the arrows and Enter belong to the text.
      const rest = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, undefined, "\u0000");
      if (/^[^[]*\]\]/.test(rest)) return null;
      const match = /\[\[([^[\]|\n]*)$/.exec(before);
      return match ? { query: match[1] ?? "", from: selection.from - match[0].length, to: selection.from } : null;
    },
  });
  // The highlighted option, for the words it was chosen with.
  const [highlight, setHighlight] = useState({ words: "", at: 0 });
  const [closedAt, setClosedAt] = useState<number | null>(null);

  const words = titleKey(typed?.query ?? "");
  const seen = new Set<string>();
  const options = typed
    ? notes
        .filter((n) => {
          const key = titleKey(n.title);
          if (!key.includes(words) || seen.has(key) || /\[\[|\]\]|\|/.test(n.title)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, MAX)
    : [];
  const open = typed !== null && closedAt !== typed.from && options.length > 0;
  const current = highlight.words === words ? Math.min(highlight.at, options.length - 1) : 0;

  function pick(title: string) {
    if (!typed) return;
    const { state, view } = editor;
    view.dispatch(state.tr.insertText(`[[${title}]]`, typed.from, typed.to));
    view.focus();
  }

  useImperativeHandle(ref, () => ({
    onKey(key) {
      if (!open) return false;
      if (key === "ArrowDown") setHighlight({ words, at: (current + 1) % options.length });
      else if (key === "ArrowUp") setHighlight({ words, at: (current - 1 + options.length) % options.length });
      else if (key === "Escape") setClosedAt(typed.from);
      else if (key === "Enter" || key === "Tab") pick(options[current]?.title ?? "");
      else return false;
      return true;
    },
  }));

  if (!open) return null;
  let place: { left: number; top?: number; bottom?: number } = { left: 0, top: 0 };
  try {
    const caret = editor.view.coordsAtPos(typed.from);
    const box = editor.view.dom.closest(".note-main")?.getBoundingClientRect();
    if (box) {
      const left = Math.max(0, Math.min(caret.left - box.left, box.width - WIDTH));
      // Above the line when there is no room below it.
      place =
        caret.bottom + HEIGHT > box.bottom
          ? { left, bottom: box.bottom - caret.top + 4 }
          : { left, top: caret.bottom - box.top + 4 };
    }
  } catch {
    // No layout to measure (tests): the list sits at the top.
  }
  return (
    <ul className="link-suggest" role="listbox" aria-label="Link to a note" style={place}>
      {options.map((n, i) => (
        <li
          key={n.id}
          role="option"
          aria-selected={i === current}
          onMouseDown={(e) => {
            e.preventDefault(); // keep the cursor in the note
            pick(n.title);
          }}
        >
          {n.title}
        </li>
      ))}
    </ul>
  );
}

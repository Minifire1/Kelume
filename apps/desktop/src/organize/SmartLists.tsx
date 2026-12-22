import { useState } from "react";

import type { ItemKind } from "../api/client";
import { useLabels } from "./labels";

interface Props {
  kind: ItemKind;
  /** The list's filter now, as the JSON a smart list keeps. */
  current: string;
  /** Whether anything is filtered now; only then can it be saved. */
  filtered: boolean;
  /** Shows a smart list: the list takes on its filter. */
  onApply: (filter: string) => void;
  /** Clicking the smart list in use again: back to the whole list. */
  onClear: () => void;
}

/**
 * Saved filters above a list (v1.3.4): one click shows the chats or notes a
 * saved filter matches; "Save as smart list" keeps the filter in use now
 * under a name. Hidden until there is a filter or a saved one, so a plain
 * list looks as it did. Ctrl+K lists them too.
 */
export function SmartLists({ kind, current, filtered, onApply, onClear }: Props) {
  const labels = useLabels();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const mine = labels.smartLists.filter((l) => l.kind === kind);
  const saved = mine.some((l) => l.filter === current);
  if (mine.length === 0 && !filtered) return null;
  const word = kind === "chat" ? "chats" : "notes";

  return (
    <div className="smart-lists" role="group" aria-label={`Smart lists of ${word}`}>
      <span className="label">Smart lists</span>
      {mine.map((l) => (
        <span key={l.id} className="smart-list">
          <button
            type="button"
            className="smart-list-name"
            aria-pressed={l.filter === current}
            onClick={() => {
              if (l.filter === current) onClear();
              else onApply(l.filter);
            }}
          >
            {l.name}
          </button>
          <button
            type="button"
            className="smart-list-remove"
            aria-label={`Delete smart list ${l.name}`}
            onClick={() => void labels.deleteSmartList(l.id)}
          >
            <span aria-hidden="true">×</span>
          </button>
        </span>
      ))}
      {filtered && !saved && !naming && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setNaming(true);
          }}
        >
          Save as smart list
        </button>
      )}
      {naming && (
        <form
          className="name-form"
          onSubmit={(e) => {
            e.preventDefault();
            void labels.saveSmartList(kind, name, current).then((made) => {
              if (!made) return;
              setNaming(false);
              setName("");
            });
          }}
        >
          <input
            className="field"
            aria-label="Smart list name"
            placeholder="Name this filter"
            maxLength={40}
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setNaming(false);
              }
            }}
          />
          <button type="submit" className="button" disabled={!name.trim()}>
            Save
          </button>
        </form>
      )}
      {labels.error && naming && (
        <p className="notice-error" role="alert">
          {labels.error.message}
        </p>
      )}
    </div>
  );
}

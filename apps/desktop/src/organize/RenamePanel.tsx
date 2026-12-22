import { useState } from "react";

import { api, toUiError, type ItemKind, type ItemTitle } from "../api/client";
import { renamed, type RenameRule } from "./rename";
import { announceChanged, useOfferUndo } from "./undo";

interface Props {
  kind: ItemKind;
  /** The picked items and their titles, in list order. */
  items: ItemTitle[];
  onDone: (count: number) => void;
}

/** New titles shown before anything is changed. */
const PREVIEW = 3;

/**
 * Bulk rename in the selection bar (v1.3.5): add text before or after,
 * find and replace, or number them. The new titles are shown first, and the
 * corner notice offers Undo afterwards.
 */
export function RenamePanel({ kind, items, onDone }: Props) {
  const offerUndo = useOfferUndo();
  const [mode, setMode] = useState<RenameRule["mode"]>("prefix");
  const [find, setFind] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rule: RenameRule = mode === "replace" ? { mode, find, text } : { mode, text };
  const changes = text || (mode === "replace" && find) ? renamed(items, rule) : [];
  const before = new Map(items.map((i) => [i.id, i.title]));

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const old = await api.renameItems(kind, changes);
      const ids = old.map((o) => o.id);
      announceChanged(kind, ids);
      const n = old.length;
      const what = kind === "chat" ? (n === 1 ? "conversation" : "conversations") : n === 1 ? "note" : "notes";
      offerUndo(kind, ids, `Renamed ${String(n)} ${what}`, {
        label: "Rename",
        run: async () => {
          await api.renameItems(kind, old);
        },
      });
      setText("");
      setFind("");
      onDone(n);
    } catch (e) {
      setError(toUiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="selection-tags rename-panel"
      aria-label="Rename the selection"
      onSubmit={(e) => {
        e.preventDefault();
        if (changes.length > 0) void apply();
      }}
    >
      <select
        className="field"
        aria-label="How to rename"
        value={mode}
        onChange={(e) => {
          setMode(e.target.value as RenameRule["mode"]);
        }}
      >
        <option value="prefix">Add to the start</option>
        <option value="suffix">Add to the end</option>
        <option value="replace">Find and replace</option>
        <option value="number">Number them</option>
      </select>
      {mode === "replace" && (
        <input
          className="field"
          aria-label="Text to find"
          placeholder="Find"
          value={find}
          maxLength={200}
          onChange={(e) => {
            setFind(e.target.value);
          }}
        />
      )}
      <input
        className="field"
        aria-label={mode === "replace" ? "Replace with" : mode === "number" ? "Name to number" : "Text to add"}
        placeholder={mode === "replace" ? "Replace with" : mode === "number" ? "Name" : "Text to add"}
        value={text}
        maxLength={200}
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      {changes.length > 0 ? (
        <ul className="rename-preview" aria-label="New titles">
          {changes.slice(0, PREVIEW).map((c) => (
            <li key={c.id}>
              <s className="hint">{before.get(c.id)}</s>
              <span>{c.title || "(empty)"}</span>
            </li>
          ))}
          {changes.length > PREVIEW && <li className="hint">and {changes.length - PREVIEW} more</li>}
        </ul>
      ) : (
        (text || find) && <p className="hint">No title would change.</p>
      )}
      <button type="submit" className="button" disabled={busy || changes.length === 0}>
        Rename {changes.length > 0 ? changes.length : ""}
      </button>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

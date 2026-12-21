import { useState } from "react";

import { COLORS, colorName, useLabels } from "./labels";
import { tagLabel } from "./marks";

/**
 * Settings › Tags (v1.3.0): every tag with how many chats and notes carry
 * it, its own color (v1.3.3; click the chosen one again to take it off), rename (onto another tag's name joins the two) and delete (the tag
 * comes off everything; the chats and notes stay).
 */
export function TagSettings() {
  const labels = useLabels();
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [name, setName] = useState("");

  return (
    <div className="group">
      <h2 className="group-title">Tags</h2>
      {labels.tags.length === 0 ? (
        <p className="hint">
          No tags yet. Open the ⋯ menu on a chat or a note to add one; the tags you use appear here.
        </p>
      ) : (
        <ul className="tag-settings-list" aria-label="Tags">
          {labels.tags.map((t) => (
            <li key={t.id}>
              {editing === t.id ? (
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void labels.renameTag(t.id, name).then((ok) => {
                      if (ok) setEditing(null);
                    });
                  }}
                >
                  <input
                    className="field"
                    aria-label={`New name for tag ${t.name}`}
                    value={name}
                    maxLength={64}
                    autoFocus
                    onChange={(e) => {
                      setName(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setEditing(null);
                    }}
                  />
                  <button type="submit" className="button" disabled={!name.trim()}>
                    Save
                  </button>
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => {
                      setEditing(null);
                    }}
                  >
                    Cancel
                  </button>
                </form>
              ) : confirming === t.id ? (
                <>
                  <span>
                    Take <span className="tag-name">#{t.name}</span> off {t.chats + t.notes}{" "}
                    {t.chats + t.notes === 1 ? "item" : "items"}? They stay; only the tag goes.
                  </span>
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => {
                      setConfirming(null);
                      void labels.deleteTag(t.id);
                    }}
                  >
                    Delete tag
                  </button>
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => {
                      setConfirming(null);
                    }}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <span className="tag-name">{tagLabel(t.name, t.color)}</span>
                  <span className="tag-colors" role="group" aria-label={`Color of tag ${t.name}`}>
                    {COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className="swatch swatch-small"
                        data-color={c}
                        aria-label={colorName(c)}
                        aria-pressed={t.color === c}
                        onClick={() => void labels.setTagColor(t.id, t.color === c ? null : c)}
                      />
                    ))}
                  </span>
                  <span className="hint">
                    {t.chats} {t.chats === 1 ? "chat" : "chats"}, {t.notes} {t.notes === 1 ? "note" : "notes"}
                  </span>
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Rename tag ${t.name}`}
                    onClick={() => {
                      setName(t.name);
                      setEditing(t.id);
                    }}
                  >
                    rename
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Delete tag ${t.name}`}
                    onClick={() => {
                      setConfirming(t.id);
                    }}
                  >
                    delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        A tag's color shows as a small mark next to it in the lists and in Ctrl+O. Deleting a tag only takes it off:
        your chats and notes stay. Renaming a tag to the name of another tag joins the two.
      </p>
      {labels.error && (
        <p className="notice-error" role="alert">
          {labels.error.message}
        </p>
      )}
    </div>
  );
}

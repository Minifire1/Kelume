import { useState, type DragEvent } from "react";

import type { ChatGroup } from "../api/client";
import { useLabels } from "../organize/labels";

interface Props {
  group: ChatGroup;
  /** Chats of the group the list shows now (filters may hide some). */
  shown: number;
  open: boolean;
  onToggle: () => void;
  /** Lets a chat be dropped on the header to move it into the group. */
  drop: {
    "data-drop": string | undefined;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: () => void;
    onDrop: (e: DragEvent) => void;
  };
}

/**
 * The head of a chat group in the chat list (v1.3.3): fold or open it,
 * rename it, or delete it. Deleting asks first and keeps the chats, which
 * go back to the list out of any group. Looks like a notes folder.
 */
export function ChatGroupHeader({ group, shown, open, onToggle, drop }: Props) {
  const labels = useLabels();
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const [name, setName] = useState(group.name);

  if (mode === "rename") {
    return (
      <div className="folder-head">
        <form
          className="name-form"
          onSubmit={(e) => {
            e.preventDefault();
            void labels.renameGroup(group.id, name).then((ok) => {
              if (ok) setMode(null);
            });
          }}
        >
          <input
            className="field"
            aria-label="Group name"
            maxLength={60}
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setMode(null);
              }
            }}
          />
          <button type="submit" className="button" disabled={!name.trim()}>
            Save
          </button>
        </form>
        {labels.error && (
          <p className="notice-error" role="alert">
            {labels.error.message}
          </p>
        )}
      </div>
    );
  }

  if (mode === "delete") {
    return (
      <div className="folder-head chat-group-confirm" role="group" aria-label={`Delete group ${group.name}`}>
        <span className="hint">
          Delete the group {group.name}?{" "}
          {group.chats > 0 ? `Its ${String(group.chats)} ${group.chats === 1 ? "chat stays" : "chats stay"}, out of any group.` : ""}
        </span>
        <button
          type="button"
          className="button button-danger"
          onClick={() => {
            setMode(null);
            void labels.deleteGroup(group.id);
          }}
        >
          Delete group
        </button>
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setMode(null);
          }}
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="folder-head" {...drop}>
      <h2 className="folder-name label">
        <button
          type="button"
          className="folder-toggle"
          aria-expanded={open}
          aria-label={`${open ? "Fold" : "Open"} group ${group.name}`}
          onClick={onToggle}
        >
          <span className="folder-chevron mono" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          {group.name}
          <span className="folder-count mono" aria-hidden="true">
            {shown > 0 ? shown : ""}
          </span>
        </button>
      </h2>
      <span className="folder-tools">
        <button
          type="button"
          className="link-button"
          aria-label={`Rename group ${group.name}`}
          onClick={() => {
            setName(group.name);
            setMode("rename");
          }}
        >
          rename
        </button>
        <button
          type="button"
          className="link-button"
          aria-label={`Delete group ${group.name}`}
          onClick={() => {
            setMode("delete");
          }}
        >
          delete
        </button>
      </span>
    </div>
  );
}

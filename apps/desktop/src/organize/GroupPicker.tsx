import { useState } from "react";

import { useLabels } from "./labels";

interface Props {
  /** The chats to move. */
  ids: string[];
  /** The group they are all in, "" for none, or null when they differ. */
  current: string | null;
  label: string;
  /** After a move, with the group's name (null: out of any group). */
  onMoved?: (groupName: string | null) => void;
}

const NEW = "__new__";

/**
 * Chooses a chat group (v1.3.3): any existing one, no group, or a new one
 * named on the spot. Used by a chat's ⋯ menu and the selection bar.
 */
export function GroupPicker({ ids, current, label, onMoved }: Props) {
  const labels = useLabels();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  async function moveTo(groupId: string | null) {
    if (await labels.moveToGroup(ids, groupId)) {
      onMoved?.(groupId === null ? null : (labels.groups.find((g) => g.id === groupId)?.name ?? null));
    }
  }

  if (naming) {
    return (
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault();
          void (async () => {
            const created = await labels.createGroup(name);
            if (!created) return;
            setNaming(false);
            setName("");
            if (await labels.moveToGroup(ids, created.id)) onMoved?.(created.name);
          })();
        }}
      >
        <input
          className="field"
          aria-label="New group name"
          placeholder="Group name"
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
              setNaming(false);
            }
          }}
        />
        <button type="submit" className="button" disabled={!name.trim()}>
          Add
        </button>
      </form>
    );
  }

  return (
    <select
      className="field"
      aria-label={label}
      value={current ?? ""}
      onChange={(e) => {
        const value = e.target.value;
        if (value === NEW) setNaming(true);
        else void moveTo(value || null);
      }}
    >
      {current === null && <option value="">Move to group…</option>}
      <option value="">{current === null ? "Out of any group" : "No group"}</option>
      {labels.groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
      <option value={NEW}>New group…</option>
    </select>
  );
}

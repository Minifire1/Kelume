import { useEffect, useState } from "react";

import { api, type Folder } from "../api/client";
import { useLabels } from "./labels";
import { treeOrder } from "./folderTree";

interface Props {
  /** The chats to move. */
  ids: string[];
  /** The folder they are all in, "" for none, or null when they differ. */
  current: string | null;
  label: string;
  /** After a move, with the folder's name (null: out of any folder). */
  onMoved?: (folderName: string | null) => void;
}

/**
 * Puts chats in a note folder (v1.3.5), from a chat's ⋯ menu or the
 * selection bar. Folders are made in Notes, so this only chooses one.
 */
export function FolderPicker({ ids, current, label, onMoved }: Props) {
  const labels = useLabels();
  const [folders, setFolders] = useState<Folder[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.folders().then(
      (list) => {
        if (!cancelled) setFolders(list);
      },
      () => {
        if (!cancelled) setFolders([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (folders?.length === 0) {
    return <p className="hint folder-picker-empty">Make a folder in Notes to keep chats in it.</p>;
  }

  return (
    <select
      className="field"
      aria-label={label}
      value={current ?? "__mixed__"}
      disabled={folders === null}
      onChange={(e) => {
        const folderId = e.target.value || null;
        void labels.setChatFolder(ids, folderId).then((ok) => {
          if (ok) onMoved?.(folderId === null ? null : (folders?.find((f) => f.id === folderId)?.name ?? null));
        });
      }}
    >
      {current === null && (
        <option value="__mixed__" disabled>
          Move to folder…
        </option>
      )}
      <option value="">No note folder</option>
      {treeOrder(folders ?? []).map(({ folder, depth }) => (
        <option key={folder.id} value={folder.id}>
          {"\u2003".repeat(depth)}
          {folder.name}
        </option>
      ))}
    </select>
  );
}

import type { Folder } from "../api/client";

/** Folders in tree order with their depth, for a "move to" list. */
export function treeOrder(
  folders: Folder[],
  parentId: string | null = null,
  depth = 0,
): { folder: Folder; depth: number }[] {
  const known = new Set(folders.map((f) => f.id));
  return folders
    .filter((f) => (parentId === null ? f.parentId === null || !known.has(f.parentId) : f.parentId === parentId))
    .flatMap((folder) => [{ folder, depth }, ...treeOrder(folders, folder.id, depth + 1)]);
}

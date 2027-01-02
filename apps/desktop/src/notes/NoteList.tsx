import { useEffect, useState, type DragEvent } from "react";

import type { Conversation, Folder, ItemColor, NoteSummary } from "../api/client";
import { shortDate } from "../chat/format";
import { ItemMenu } from "../organize/ItemMenu";
import { ListFilter } from "../organize/ListFilter";
import { COLORS, isFiltering, organize, useLabels, type LabelFilter } from "../organize/labels";
import { savedChoice, savedString, savedStrings, useListMemory } from "../organize/listMemory";
import { treeOrder } from "../organize/folderTree";
import { ColorMark, TagLine } from "../organize/marks";
import { SelectionBar } from "../organize/SelectionBar";
import { SmartLists } from "../organize/SmartLists";
import { useSelection, type Selection } from "../organize/selection";

interface Props {
  notes: NoteSummary[];
  folders: Folder[];
  trashCount: number;
  selectedId: string | null;
  trashOpen: boolean;
  onSelect: (id: string) => void;
  onNew: (folderId: string | null) => void;
  onOpenTrash: () => void;
  onCreateFolder: (parentId: string | null, name: string) => Promise<boolean>;
  onRenameFolder: (id: string, name: string) => Promise<boolean>;
  onDeleteFolder: (id: string) => void;
  onExportFolder: (id: string) => void;
  /** Moves a folder, with all it holds, into another (null: to the top). */
  onMoveFolder: (id: string, parentId: string | null) => Promise<boolean>;
  /** Moves a note into a folder (null: out of every folder). */
  onMoveNote: (id: string, folderId: string | null) => Promise<boolean>;
  /** Notes the selection bar moved to the trash (v1.3.2). */
  onTrashed: (ids: string[]) => void;
  /** Chats kept in note folders (v1.3.5). */
  chats: Conversation[];
  onOpenChat: (id: string) => void;
  /** Moves a chat into a folder (null: out of every folder). */
  onMoveChat: (id: string, folderId: string | null) => void;
  duplicatesOpen: boolean;
  onOpenDuplicates: () => void;
  /** Importing from another app or folder (v1.4.3). */
  importOpen: boolean;
  onOpenImport: () => void;
}

/** What is being dragged, shared down the tree. */
interface Drag {
  kind: "note" | "folder" | "chat";
  id: string;
}

/** Folders and notes hold their drag state and the folders that are folded shut. */
interface Tree {
  drag: Drag | null;
  setDrag: (drag: Drag | null) => void;
  closed: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** Picking several notes (v1.3.2); dragging is off meanwhile. */
  pick: Selection;
}

/** What the notes list remembers between starts (v1.3.3). */
interface NoteListState {
  tag: string | null;
  color: ItemColor | null;
  /** Folders folded shut, by id. */
  closed: string[];
}

const DEFAULT_NOTE_LIST: NoteListState = { tag: null, color: null, closed: [] };

/** The part a smart list keeps (v1.3.4), as JSON written one way only. */
function noteSmartFilter(state: NoteListState): string {
  return JSON.stringify({ tag: state.tag, color: state.color });
}

function readNoteList(saved: Record<string, unknown>): NoteListState {
  return {
    tag: savedString(saved.tag),
    color: savedChoice<ItemColor | "">(saved.color, [...COLORS, ""], "") || null,
    closed: savedStrings(saved.closed),
  };
}

/** The folder with every folder inside it, at any depth. */
function withinFolder(folders: Folder[], id: string): Set<string> {
  const found = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && found.has(f.parentId) && !found.has(f.id)) {
        found.add(f.id);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * The notes column: search and new-note tools, then notes outside any
 * folder, then the folder tree, then the trash. Within a folder the most
 * recently changed note comes first.
 */
export function NoteList(props: Props) {
  const { folders, selectedId, onSelect, onNew } = props;
  const labels = useLabels();
  const [creating, setCreating] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  // Filters and folded folders are kept between starts (v1.3.3).
  const [saved, remember] = useListMemory("notes", DEFAULT_NOTE_LIST, readNoteList);
  const closed: ReadonlySet<string> = new Set(saved.closed);
  const [overTop, setOverTop] = useState(false);
  // A saved tag that no longer exists filters nothing.
  const tagKnown = saved.tag !== null && labels.tags.some((t) => t.name.toLowerCase() === saved.tag?.toLowerCase());
  const filter: LabelFilter = { tag: tagKnown ? saved.tag : null, color: saved.color };
  const setFilter = (next: LabelFilter) => {
    remember((s) => ({ ...s, tag: next.tag, color: next.color }));
  };
  // The archive (v1.3.4) shows in place of the tree, as a flat list.
  const [inArchive, setInArchive] = useState(false);
  const applySmart = (json: string) => {
    try {
      const next = readNoteList(JSON.parse(json) as Record<string, unknown>);
      remember((s) => ({ ...s, tag: next.tag, color: next.color }));
    } catch {
      // A smart list that cannot be read changes nothing.
    }
  };
  const request = labels.listRequest?.kind === "note" ? labels.listRequest : null;
  useEffect(() => {
    if (!request) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a request from Ctrl+K, taken once
    if (request.show.type === "archived") setInArchive(true);
    else {
      const id = request.show.id;
      const found = labels.smartLists.find((l) => l.id === id);
      if (found) {
        setInArchive(false);
        applySmart(found.filter);
      }
    }
    labels.tookList(request.seq);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, [request?.seq]);
  const archivedCount = props.notes.filter((n) => labels.archived("note", n.id)).length;
  // Pinned notes sit at the top whatever their folder; with a filter on, or
  // in the archive, the folder tree gives way to a flat list.
  const filtering = isFiltering(filter) || inArchive;
  const { pinned, rest: unpinned } = organize(props.notes, "note", labels.get, filter, inArchive);
  const notes = unpinned;
  const known = new Set(folders.map((f) => f.id));
  const loose = notes.filter((n) => n.folderId === null || !known.has(n.folderId));
  const top = folders.filter((f) => f.parentId === null || !known.has(f.parentId));
  // Top to bottom as listed, for picking a run with Shift.
  const order = [
    ...pinned,
    ...(filtering
      ? notes
      : [...loose, ...treeOrder(folders).flatMap(({ folder }) => notes.filter((n) => n.folderId === folder.id))]),
  ].map((n) => n.id);
  const pick = useSelection(order);
  const tree: Tree = {
    drag,
    setDrag,
    closed,
    toggle: (id) => {
      remember((s) => ({ ...s, closed: s.closed.includes(id) ? s.closed.filter((c) => c !== id) : [...s.closed, id] }));
    },
    pick,
  };

  return (
    <div
      className="conversations notes-list"
      onKeyDown={(e) => {
        if (pick.active && e.key === "Escape") {
          e.preventDefault();
          pick.stop();
        }
      }}
    >
      <div className="conversations-tools">
        <button
          type="button"
          className="new-conversation"
          aria-keyshortcuts="Control+N"
          onClick={() => {
            onNew(null);
          }}
        >
          <span>New note</span>
          <span className="nav-shortcut mono" aria-hidden="true">
            Ctrl N
          </span>
        </button>
        {creating ? (
          <NameForm
            label="New folder name"
            initial=""
            submitLabel="Add"
            onCancel={() => {
              setCreating(false);
            }}
            onSubmit={async (name) => {
              if (await props.onCreateFolder(null, name)) setCreating(false);
            }}
          />
        ) : (
          <button
            type="button"
            className="new-conversation quiet"
            onClick={() => {
              setCreating(true);
            }}
          >
            <span>New folder</span>
          </button>
        )}
      </div>
      {pick.active ? (
        <SelectionBar
          kind="note"
          selection={pick}
          shown={order.length}
          titles={new Map(props.notes.map((n) => [n.id, n.title]))}
          onTrashed={props.onTrashed}
          inArchive={inArchive}
        />
      ) : (
        props.notes.length > 0 && (
          <button type="button" className="link-button list-select" onClick={pick.start}>
            Select
          </button>
        )
      )}
      {inArchive ? (
        <div className="archive-head">
          <h2 className="label">Archived notes</h2>
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setInArchive(false);
            }}
          >
            Back
          </button>
        </div>
      ) : (
        <SmartLists
          kind="note"
          current={noteSmartFilter(saved)}
          filtered={isFiltering(filter)}
          onApply={applySmart}
          onClear={() => {
            remember((s) => ({ ...s, tag: null, color: null }));
          }}
        />
      )}
      <ListFilter kind="note" filter={filter} onChange={setFilter} ids={props.notes.map((n) => n.id)} />
      <div
        className="notes-groups"
        data-drop={overTop ? "top" : undefined}
        onDragOver={(e) => {
          if (drag && e.target === e.currentTarget) {
            e.preventDefault();
            setOverTop(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.target === e.currentTarget) setOverTop(false);
        }}
        onDrop={(e) => {
          if (!drag || e.target !== e.currentTarget) return;
          e.preventDefault();
          setOverTop(false);
          dropOn(drag, null, props);
        }}
      >
        {props.notes.length === 0 && folders.length === 0 ? (
          <p className="conversations-empty hint">Notes you write appear here.</p>
        ) : null}
        {filtering && pinned.length + notes.length === 0 && (
          <p className="conversations-empty hint">
            {inArchive
              ? "No archived note matches. Archive a note from its ⋯ menu to hide it here."
              : "No note matches this filter."}
          </p>
        )}
        {pinned.length > 0 && (
          <>
            <h2 className="list-group-label label">Pinned</h2>
            <NoteItems label="Pinned notes" notes={pinned} selectedId={selectedId} onSelect={onSelect} tree={tree} />
          </>
        )}
        {filtering ? (
          notes.length > 0 && (
            <>
              {!inArchive && <h2 className="list-group-label label">Matching notes</h2>}
              <NoteItems
                label={inArchive ? "Archived notes" : "Matching notes"} notes={notes} selectedId={selectedId} onSelect={onSelect} tree={tree} />
            </>
          )
        ) : (
          <>
            {loose.length > 0 && (
              <NoteItems label="Notes" notes={loose} selectedId={selectedId} onSelect={onSelect} tree={tree} />
            )}
            {top.map((folder) => (
              <FolderGroup key={folder.id} folder={folder} {...props} notes={notes} tree={tree} />
            ))}
            {drag && (
              <p className="folder-drop-hint hint">
                Drop on a folder to put it there, or on empty space here to take it out of its folder.
              </p>
            )}
          </>
        )}
      </div>
      {(archivedCount > 0 || inArchive) && (
        <button
          type="button"
          className="conversation-item notes-trash list-archive"
          aria-pressed={inArchive}
          onClick={() => {
            setInArchive((a) => !a);
          }}
        >
          <span className="conversation-title">Archived</span>
          <span className="conversation-meta mono">{archivedCount > 0 ? archivedCount : ""}</span>
        </button>
      )}
      {props.notes.length > 1 && (
        <button
          type="button"
          className="conversation-item notes-trash list-duplicates"
          aria-current={props.duplicatesOpen ? "true" : undefined}
          onClick={props.onOpenDuplicates}
        >
          <span className="conversation-title">Duplicates</span>
        </button>
      )}
      <button
        type="button"
        className="conversation-item notes-trash list-duplicates"
        aria-current={props.importOpen ? "true" : undefined}
        onClick={props.onOpenImport}
      >
        <span className="conversation-title">Import</span>
      </button>
      <button
        type="button"
        className="conversation-item notes-trash"
        aria-current={props.trashOpen ? "true" : undefined}
        onClick={props.onOpenTrash}
      >
        <span className="conversation-title">Trash</span>
        <span className="conversation-meta mono">{props.trashCount > 0 ? props.trashCount : ""}</span>
      </button>
    </div>
  );
}

function NoteItems({
  label,
  notes,
  selectedId,
  onSelect,
  tree,
}: {
  label: string;
  notes: NoteSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  tree: Tree;
}) {
  const labels = useLabels();
  const picking = tree.pick.active;
  return (
    <ul className="conversation-list notes-items" aria-label={label}>
      {notes.map((n) => (
        <li
          key={n.id}
          className="item-row"
          draggable={!picking}
          data-picked={picking && tree.pick.has(n.id) ? "true" : undefined}
          data-dragging={tree.drag?.id === n.id ? "true" : undefined}
          onDragStart={(e) => {
            startDrag(e, { kind: "note", id: n.id });
            tree.setDrag({ kind: "note", id: n.id });
          }}
          onDragEnd={() => {
            tree.setDrag(null);
          }}
        >
          <button
            type="button"
            className="conversation-item"
            aria-current={!picking && n.id === selectedId ? "true" : undefined}
            role={picking ? "checkbox" : undefined}
            aria-checked={picking ? tree.pick.has(n.id) : undefined}
            onClick={(e) => {
              // Ctrl+click starts picking; while picking a click picks, Shift picks a run.
              if (picking || e.ctrlKey || e.metaKey) tree.pick.toggle(n.id, e.shiftKey);
              else onSelect(n.id);
            }}
          >
            {picking && <span className="pick-box" aria-hidden="true" />}
            <span className="conversation-text">
              <span className="conversation-title" id={`title-note-${n.id}`}>
                <ColorMark labels={labels.get("note", n.id)} />
                {n.title}
              </span>
              <TagLine labels={labels.get("note", n.id)} />
            </span>
            <span className="conversation-meta mono">{shortDate(n.updatedAt)}</span>
          </button>
          {!picking && <ItemMenu kind="note" id={n.id} title={n.title} titleId={`title-note-${n.id}`} />}
        </li>
      ))}
    </ul>
  );
}

/** What a drop of `drag` on folder `target` (null: the top) does. */
function dropOn(drag: Drag, target: string | null, props: Props) {
  if (drag.kind === "chat") props.onMoveChat(drag.id, target);
  else if (drag.kind === "note") void props.onMoveNote(drag.id, target);
  else void props.onMoveFolder(drag.id, target);
}

function startDrag(e: DragEvent, drag: Drag) {
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", `${drag.kind}:${drag.id}`);
}

function FolderGroup(props: Props & { folder: Folder; tree: Tree }) {
  const { folder, notes, folders, selectedId, onSelect, onNew, tree } = props;
  const [form, setForm] = useState<"rename" | "subfolder" | "move" | null>(null);
  const [over, setOver] = useState(false);
  const open = !tree.closed.has(folder.id);
  // A folder cannot go into itself or into what it holds.
  const blocked = tree.drag?.kind === "folder" ? withinFolder(folders, tree.drag.id) : null;
  const canDrop = tree.drag !== null && !blocked?.has(folder.id);
  const inside = notes.filter((n) => n.folderId === folder.id);
  // Chats kept here (v1.3.5), except archived ones.
  const labels = useLabels();
  const insideChats = props.chats.filter(
    (c) => labels.get("chat", c.id)?.folder === folder.id && !labels.archived("chat", c.id),
  );
  const children = folders.filter((f) => f.parentId === folder.id);
  // Chats do not hold a folder back from being deleted: they stay, out of it.
  const empty = folder.notes === 0 && folder.folders === 0;
  const tool = (label: string, name: string, run: () => void) => (
    <button type="button" className="link-button" aria-label={`${name} ${folder.name}`} onClick={run}>
      {label}
    </button>
  );

  return (
    <section className="folder" aria-label={`Folder ${folder.name}`}>
      <div
        className="folder-head"
        draggable={form === null}
        data-drop={over && canDrop ? "true" : undefined}
        onDragStart={(e) => {
          e.stopPropagation();
          startDrag(e, { kind: "folder", id: folder.id });
          tree.setDrag({ kind: "folder", id: folder.id });
        }}
        onDragEnd={() => {
          tree.setDrag(null);
          setOver(false);
        }}
        onDragOver={(e) => {
          if (canDrop) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => {
          setOver(false);
        }}
        onDrop={(e) => {
          setOver(false);
          if (!tree.drag || !canDrop) return;
          e.preventDefault();
          e.stopPropagation();
          dropOn(tree.drag, folder.id, props);
        }}
      >
        {form === "rename" ? (
          <NameForm
            label="Folder name"
            initial={folder.name}
            submitLabel="Save"
            onCancel={() => {
              setForm(null);
            }}
            onSubmit={async (name) => {
              if (await props.onRenameFolder(folder.id, name)) setForm(null);
            }}
          />
        ) : (
          <>
            <h2 className="folder-name label">
              <button
                type="button"
                className="folder-toggle"
                aria-expanded={open}
                aria-label={`${open ? "Fold" : "Open"} folder ${folder.name}`}
                onClick={() => {
                  tree.toggle(folder.id);
                }}
              >
                <span className="folder-chevron mono" aria-hidden="true">
                  {open ? "▾" : "▸"}
                </span>
                {folder.name}
                <span className="folder-count mono" aria-hidden="true">
                  {folder.notes + folder.folders + insideChats.length || ""}
                </span>
              </button>
            </h2>
            <span className="folder-tools">
              {tool("+note", "New note in", () => {
                onNew(folder.id);
              })}
              {tool("+folder", "New folder in", () => {
                setForm("subfolder");
              })}
              {tool("rename", "Rename", () => {
                setForm("rename");
              })}
              {tool("move", "Move", () => {
                setForm("move");
              })}
              {!empty &&
                tool("export", "Export", () => {
                  props.onExportFolder(folder.id);
                })}
              {empty &&
                tool("delete", "Delete", () => {
                  props.onDeleteFolder(folder.id);
                })}
            </span>
          </>
        )}
      </div>
      {form === "move" && (
        <div className="folder-head">
          <select
            className="field"
            aria-label={`Move ${folder.name} to`}
            value={folder.parentId ?? ""}
            autoFocus
            onChange={(e) => {
              const target = e.target.value || null;
              setForm(null);
              if (target !== folder.parentId) void props.onMoveFolder(folder.id, target);
            }}
            onBlur={() => {
              setForm(null);
            }}
          >
            <option value="">Top level</option>
            {treeOrder(folders)
              .filter(({ folder: f }) => !withinFolder(folders, folder.id).has(f.id))
              .map(({ folder: f, depth }) => (
                <option key={f.id} value={f.id}>
                  {"\u2003".repeat(depth)}
                  {f.name}
                </option>
              ))}
          </select>
        </div>
      )}
      {form === "subfolder" && (
        <div className="folder-head">
          <NameForm
            label={`New folder in ${folder.name}`}
            initial=""
            submitLabel="Add"
            onCancel={() => {
              setForm(null);
            }}
            onSubmit={async (name) => {
              if (await props.onCreateFolder(folder.id, name)) setForm(null);
            }}
          />
        </div>
      )}
      {open && empty && insideChats.length === 0 ? <p className="folder-empty hint">Empty</p> : null}
      {open && inside.length > 0 && (
        <NoteItems label={folder.name} notes={inside} selectedId={selectedId} onSelect={onSelect} tree={tree} />
      )}
      {open && insideChats.length > 0 && !tree.pick.active && (
        <ul className="conversation-list notes-items folder-chats" aria-label={`Chats in ${folder.name}`}>
          {insideChats.map((c) => (
            <li
              key={c.id}
              className="item-row"
              draggable
              data-dragging={tree.drag?.id === c.id ? "true" : undefined}
              onDragStart={(e) => {
                startDrag(e, { kind: "chat", id: c.id });
                tree.setDrag({ kind: "chat", id: c.id });
              }}
              onDragEnd={() => {
                tree.setDrag(null);
              }}
            >
              <button
                type="button"
                className="conversation-item"
                onClick={() => {
                  props.onOpenChat(c.id);
                }}
              >
                <span className="conversation-text">
                  <span className="conversation-title">
                    <span className="folder-chat-kind mono">chat</span>
                    {c.title}
                  </span>
                </span>
                <span className="conversation-meta mono">{shortDate(c.updatedAt)}</span>
              </button>
              <button
                type="button"
                className="folder-chat-out"
                aria-label={`Take ${c.title} out of ${folder.name}`}
                title="Take out of the folder"
                onClick={() => {
                  props.onMoveChat(c.id, null);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && children.map((child) => <FolderGroup key={child.id} {...props} folder={child} />)}
    </section>
  );
}

function NameForm({
  label,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="name-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void onSubmit(name);
      }}
    >
      <input
        className="field"
        aria-label={label}
        value={name}
        maxLength={80}
        autoFocus
        onChange={(e) => {
          setName(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <button type="submit" className="button" disabled={!name.trim()}>
        {submitLabel}
      </button>
    </form>
  );
}

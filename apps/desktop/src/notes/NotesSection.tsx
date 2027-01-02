import { useCallback, useEffect, useRef, useState } from "react";

import { api, toUiError, type Conversation, type Folder, type Note, type NoteSummary } from "../api/client";
import { useLabels } from "../organize/labels";
import { DuplicatesView } from "./DuplicatesView";
import { ImportView } from "./ImportView";
import { ITEMS_RESTORED } from "../organize/undo";
import { useApproval } from "../permissions/ApprovalProvider";
import { NoteEditor } from "./NoteEditor";
import { NoteList } from "./NoteList";
import { TrashView } from "./TrashView";

/** Asks the section to open a note, for example from Ctrl+K search. */
export interface OpenNote {
  noteId: string;
  /** Changes on every request, so asking twice for one note still opens it. */
  seq: number;
}

interface Props {
  focusOnMount: boolean;
  open: OpenNote | null;
  onAttachToChat: (note: { id: string; title: string }) => void;
  /** A new note was asked for from outside, e.g. the Ctrl+K palette (v1.2.3). */
  createRequest?: number | null;
  /** Called once that request is taken, so a later visit does not repeat it. */
  onCreateTaken?: () => void;
  /** Opens the notes trash, for example from Ctrl+K (v1.3.2). */
  trashRequest?: number | null;
  /** Called once that request is taken. */
  onTrashTaken?: () => void;
  /** Opens the duplicates view, for example from Ctrl+K (v1.3.5). */
  duplicatesRequest?: number | null;
  onDuplicatesTaken?: () => void;
  /** Opens the import view, for example from Ctrl+K (v1.4.3). */
  importRequest?: number | null;
  onImportTaken?: () => void;
  /** Opens a chat kept in a folder (v1.3.5). */
  onOpenChat?: (id: string) => void;
  /** Opens Chat with a note beside it (v1.4.2). */
  onBeside?: (noteId: string) => void;
}

interface Notice {
  tone: "ok" | "error";
  text: string;
  /** Puts back a note that was just moved to the trash. */
  undo?: string;
}

function toSummary(note: Note): NoteSummary {
  return {
    id: note.id,
    folderId: note.folderId,
    title: note.title,
    revision: note.revision,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    trashedAt: note.trashedAt,
  };
}

function byRecent(a: NoteSummary, b: NoteSummary) {
  return b.updatedAt.localeCompare(a.updatedAt);
}

export function NotesSection({
  focusOnMount,
  open,
  onAttachToChat,
  createRequest = null,
  onCreateTaken,
  trashRequest = null,
  onTrashTaken,
  duplicatesRequest = null,
  onDuplicatesTaken,
  importRequest = null,
  onImportTaken,
  onOpenChat,
  onBeside,
}: Props) {
  const labels = useLabels();
  const [chats, setChats] = useState<Conversation[]>([]);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const withApproval = useApproval();
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  const [trash, setTrash] = useState<NoteSummary[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [current, setCurrent] = useState<Note | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const reload = useCallback(async () => {
    const [list, trashed, folderList, chatList] = await Promise.all([
      api.notes(),
      api.trashedNotes(),
      api.folders(),
      api.conversations(""),
    ]);
    setChats(chatList);
    setNotes(list);
    setTrash(trashed);
    setFolders(folderList);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.notes(), api.trashedNotes(), api.folders(), api.conversations("")])
      .then(([list, trashed, folderList, chatList]) => {
        if (cancelled) return;
        setChats(chatList);
        setNotes(list);
        setTrash(trashed);
        setFolders(folderList);
      })
      .catch((e: unknown) => {
        if (!cancelled) setNotice({ tone: "error", text: toUiError(e).message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  useEffect(() => {
    if (trashRequest === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a request from outside the section
    setTrashOpen(true);
    setDuplicatesOpen(false);
      setImportOpen(false);
    onTrashTaken?.();
  }, [trashRequest, onTrashTaken]);

  useEffect(() => {
    if (duplicatesRequest === null) return;
    openDuplicates();
    onDuplicatesTaken?.();
  }, [duplicatesRequest, onDuplicatesTaken]);

  useEffect(() => {
    if (importRequest === null) return;
    openImport();
    onImportTaken?.();
  }, [importRequest, onImportTaken]);

  function openImport() {
    setNotice(null);
    setTrashOpen(false);
    setDuplicatesOpen(false);
    // The editor closes (and saves) first.
    setCurrent(null);
    setImportOpen(true);
  }

  function openDuplicates() {
    setNotice(null);
    setTrashOpen(false);
    // The editor closes (and saves), so nothing on screen goes stale.
    setCurrent(null);
    setImportOpen(false);
    setDuplicatesOpen(true);
  }

  // Undo, a rename or a merge changed notes or chats: list them again. An
  // open note takes in the change itself (NoteEditor).
  useEffect(() => {
    function onRestored() {
      void reload();
    }
    window.addEventListener(ITEMS_RESTORED, onRestored);
    return () => {
      window.removeEventListener(ITEMS_RESTORED, onRestored);
    };
  }, [reload]);

  const select = useCallback(async (id: string) => {
    setNotice(null);
    try {
      const note = await api.note(id);
      setCurrent(note);
      setTrashOpen(false);
      setDuplicatesOpen(false);
      setImportOpen(false);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api.note(open.noteId).then(
      (note) => {
        if (cancelled) return;
        setCurrent(note);
        setTrashOpen(false);
        setDuplicatesOpen(false);
      setImportOpen(false);
      },
      (e: unknown) => {
        if (!cancelled) setNotice({ tone: "error", text: toUiError(e).message });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  const upsert = useCallback(
    (note: Note) => {
      setNotes((list) => [toSummary(note), ...(list ?? []).filter((n) => n.id !== note.id)].sort(byRecent));
      void api.folders().then(setFolders, () => undefined);
    },
    [],
  );

  const create = useCallback(
    async (folderId: string | null) => {
      setNotice(null);
      try {
        const note = await api.createNote(folderId, "");
        upsert(note);
        setCurrent(note);
        setTrashOpen(false);
        setDuplicatesOpen(false);
      setImportOpen(false);
      } catch (e) {
        setNotice({ tone: "error", text: toUiError(e).message });
      }
    },
    [upsert],
  );

  const takenCreate = useRef<number | null>(null);
  useEffect(() => {
    if (createRequest === null || takenCreate.current === createRequest) return;
    takenCreate.current = createRequest;
    onCreateTaken?.();
    void create(null);
  }, [createRequest, create, onCreateTaken]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        void create(current?.folderId ?? null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [create, current?.folderId]);

  async function attempt(run: () => Promise<unknown>): Promise<boolean> {
    setNotice(null);
    try {
      await run();
      await reload();
      return true;
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
      return false;
    }
  }

  async function undoTrash(id: string) {
    if (await attempt(() => api.restoreNote(id))) await select(id);
  }

  async function exportFolder(id: string) {
    setNotice(null);
    try {
      const done = await withApproval(() => api.exportNotes(id));
      if (done) setNotice({ tone: "ok", text: `${String(done.notes)} notes saved to ${done.path}` });
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  return (
    <div className="chat notes">
      <div className="notes-column">
        <h1 className="notes-heading" tabIndex={-1} ref={heading}>
          Notes
        </h1>
        <NoteList
          notes={notes ?? []}
          folders={folders}
          trashCount={trash.length}
          selectedId={trashOpen ? null : (current?.id ?? null)}
          chats={chats}
          onOpenChat={(id) => onOpenChat?.(id)}
          onMoveChat={(id, folderId) => void labels.setChatFolder([id], folderId)}
          duplicatesOpen={duplicatesOpen}
          onOpenDuplicates={openDuplicates}
          importOpen={importOpen}
          onOpenImport={openImport}
          trashOpen={trashOpen}
          onSelect={(id) => void select(id)}
          onNew={(folderId) => void create(folderId)}
          onOpenTrash={() => {
            setNotice(null);
            setDuplicatesOpen(false);
      setImportOpen(false);
            setTrashOpen(true);
          }}
          onCreateFolder={(parentId, name) => attempt(() => api.createFolder(parentId, name))}
          onRenameFolder={(id, name) => attempt(() => api.renameFolder(id, name))}
          onDeleteFolder={(id) => void attempt(() => api.deleteFolder(id))}
          onExportFolder={(id) => void exportFolder(id)}
          onMoveFolder={(id, parentId) => attempt(() => api.moveFolder(id, parentId))}
          onTrashed={(ids) => {
            setNotice(null);
            if (current && ids.includes(current.id)) setCurrent(null);
            void reload();
          }}
          onMoveNote={(id, folderId) =>
            attempt(async () => {
              const moved = await api.moveNote(id, folderId);
              setCurrent((c) => (c?.id === moved.id ? { ...c, folderId: moved.folderId } : c));
            })
          }
        />
      </div>
      <div className="chat-main">
        {notice && (
          <p
            className={notice.tone === "ok" ? "notes-notice" : "notice-error notes-error"}
            role={notice.tone === "ok" ? "status" : "alert"}
          >
            <span>{notice.text}</span>
            {notice.undo && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  if (notice.undo) void undoTrash(notice.undo);
                }}
              >
                Undo
              </button>
            )}
          </p>
        )}
        {importOpen ? (
          <ImportView
            onClose={() => {
              setImportOpen(false);
            }}
          />
        ) : duplicatesOpen ? (
          <DuplicatesView
            onOpenNote={(id) => void select(id)}
            onMerged={() => void reload()}
            onClose={() => {
              setDuplicatesOpen(false);
      setImportOpen(false);
            }}
          />
        ) : trashOpen ? (
          <TrashView
            notes={trash}
            onRestored={(id) => {
              void reload();
              setNotice({ tone: "ok", text: "Note restored." });
              if (current?.id === id) setCurrent(null);
            }}
            onDeleted={(ids) => {
              setTrash((list) => list.filter((n) => !ids.includes(n.id)));
              if (current && ids.includes(current.id)) setCurrent(null);
              void reload();
            }}
          />
        ) : current ? (
          <NoteEditor
            key={current.id}
            initial={current}
            folders={folders}
            notes={notes ?? []}
            onOpenNote={(id) => void select(id)}
            linksOpen={linksOpen}
            onLinksOpen={setLinksOpen}
            onChanged={upsert}
            onAttachToChat={onAttachToChat}
            onBeside={onBeside}
            onCreated={(note) => {
              upsert(note);
              setCurrent(note);
            }}
            onTrashed={(note) => {
              setCurrent(null);
              void reload();
              setNotice({ tone: "ok", text: `“${note.title}” moved to the trash.`, undo: note.id });
            }}
          />
        ) : (
          <div className="transcript-empty notes-empty">
            <div className="empty-state">
              <p>
                {notes === null
                  ? "Opening notes…"
                  : notes.length === 0
                    ? "No notes yet. A note is Markdown text kept in Kelume's data folder, with its history and full-text search."
                    : "Pick a note on the left, or find one by its words with Ctrl K."}
              </p>
              {notes !== null && (
                <button type="button" className="button" onClick={() => void create(null)}>
                  New note
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

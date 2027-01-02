import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import { api, toUiError, type Folder, type Note, type NoteSummary } from "../api/client";
import { NoteEditor } from "../notes/NoteEditor";
import { savedAt } from "../notes/time";
import { ITEMS_RESTORED, useOfferUndo } from "../organize/undo";

/** How wide the note beside the chat may be, in pixels. */
export const SIDE_MIN = 340;
export const SIDE_MAX = 760;
export const SIDE_DEFAULT = 440;
const KEY_STEP = 32;
/** Notes offered before anything is typed in the picker. */
const RECENT = 12;

const clamp = (width: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(width)));

interface Props {
  /** null: none chosen yet, so the picker shows. */
  noteId: string | null;
  onNoteId: (noteId: string | null) => void;
  onClose: () => void;
  width: number;
  onWidth: (width: number) => void;
  onOpenInNotes: (noteId: string) => void;
  onAttachToChat: (note: { id: string; title: string }) => void;
}

/**
 * A note open beside the chat (v1.4.2), edited with the same editor as in
 * Notes. Rendered only while Chat is on screen, so the two never edit the
 * same note at once. Its left edge can be dragged, or moved with the arrows.
 */
export function SideNote({ noteId, onNoteId, onClose, width, onWidth, onOpenInNotes, onAttachToChat }: Props) {
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [linksOpen, setLinksOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const drag = useRef<{ x: number; width: number } | null>(null);
  const offerUndo = useOfferUndo();
  // A note read earlier may have been saved since: never edit that copy again.
  if (note && note.id !== noteId) setNote(null);

  const reload = useCallback(() => {
    Promise.all([api.notes(), api.folders()]).then(
      ([list, folderList]) => {
        setNotes(list);
        setFolders(folderList);
      },
      (e: unknown) => {
        setError(toUiError(e).message);
      },
    );
  }, []);

  // Again each time the note changes: the picker and links show what exists now.
  useEffect(() => {
    reload();
    window.addEventListener(ITEMS_RESTORED, reload);
    return () => {
      window.removeEventListener(ITEMS_RESTORED, reload);
    };
  }, [reload, noteId]);

  useEffect(() => {
    if (noteId === null) return;
    let cancelled = false;
    api.note(noteId).then(
      (found) => {
        if (cancelled) return;
        setError(null);
        if (found.trashedAt === null) setNote(found);
        else onNoteId(null);
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(toUiError(e).message);
        onNoteId(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [noteId, onNoteId]);

  const upsert = useCallback((saved: Note) => {
    setNotes((list) => [saved, ...(list ?? []).filter((n) => n.id !== saved.id)]);
  }, []);

  async function create() {
    setError(null);
    try {
      const made = await api.createNote(null, query.trim());
      setQuery("");
      onNoteId(made.id);
    } catch (e) {
      setError(toUiError(e).message);
    }
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
  }

  const open = noteId !== null && note?.id === noteId ? note : null;
  const wanted = query.trim().toLowerCase();
  const found = (notes ?? [])
    .filter((n) => n.title.toLowerCase().includes(wanted))
    .slice(0, wanted ? 50 : RECENT);

  return (
    <aside className="side-note" aria-label="Note beside the chat" style={{ "--side-width": `${String(width)}px` } as CSSProperties}>
      <div
        className="side-resize"
        role="separator"
        tabIndex={0}
        aria-label="Width of the note"
        aria-orientation="vertical"
        aria-valuemin={SIDE_MIN}
        aria-valuemax={SIDE_MAX}
        aria-valuenow={width}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => {
          if (drag.current) onWidth(clamp(drag.current.width + drag.current.x - e.clientX));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? KEY_STEP : e.key === "ArrowRight" ? -KEY_STEP : 0;
          if (step === 0) return;
          e.preventDefault();
          onWidth(clamp(width + step));
        }}
      />
      <div className="side-head">
        <h2 className="label">Note</h2>
        <span className="side-head-actions">
          {open && (
            <>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onNoteId(null);
                }}
              >
                Other note
              </button>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onOpenInNotes(open.id);
                }}
              >
                Open in Notes
              </button>
            </>
          )}
          <button type="button" className="link-button" onClick={onClose}>
            Close
          </button>
        </span>
      </div>
      {error && (
        <p className="notice-error side-error" role="alert">
          {error}
        </p>
      )}
      {open ? (
        <NoteEditor
          key={open.id}
          initial={open}
          folders={folders}
          notes={notes ?? []}
          onOpenNote={onNoteId}
          linksOpen={linksOpen}
          onLinksOpen={setLinksOpen}
          onChanged={upsert}
          onAttachToChat={onAttachToChat}
          onCreated={(made) => {
            upsert(made);
            onNoteId(made.id);
          }}
          onTrashed={(trashed) => {
            offerUndo("note", [trashed.id], `“${trashed.title}” moved to the trash`);
            onNoteId(null);
          }}
        />
      ) : noteId === null ? (
        <form
          className="side-pick"
          onSubmit={(e) => {
            e.preventDefault();
            const first = found[0];
            if (wanted && first) onNoteId(first.id);
          }}
        >
          <input
            className="field"
            type="search"
            aria-label="Find a note by its title"
            placeholder="Find a note by its title"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
          <button type="button" className="button" onClick={() => void create()}>
            {wanted ? `New note “${query.trim()}”` : "New note"}
          </button>
          {notes !== null && found.length === 0 && (
            <p className="hint">{wanted ? "No note has these words in its title." : "No notes yet."}</p>
          )}
          <ul className="side-list" aria-label={wanted ? "Matching notes" : "Recent notes"}>
            {found.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className="history-item"
                  onClick={() => {
                    onNoteId(n.id);
                  }}
                >
                  <span className="history-title">{n.title}</span>
                  <span className="history-size mono">{savedAt(n.updatedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </form>
      ) : (
        <p className="hint side-pick">Opening…</p>
      )}
    </aside>
  );
}

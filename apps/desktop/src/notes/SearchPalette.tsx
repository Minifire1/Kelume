import { Fragment, useEffect, useId, useRef, useState } from "react";

import { api, toUiError, type Folder, type NoteSummary, type SearchHit } from "../api/client";
import { shortDate } from "../chat/format";
import { rankByName } from "../lib/match";
import { restoreDeleted, useRecentlyDeleted, type Deleted } from "../organize/deleted";
import type { Command } from "../shell/commands";

interface Props {
  onOpen: (note: NoteSummary) => void;
  onClose: () => void;
  /**
   * `attach` picks a note to send with a chat message: the empty box lists
   * the most recent notes, and notes in `skip` (already attached) are left
   * out. `open` (the default) is the Ctrl+K search.
   */
  mode?: "open" | "attach";
  skip?: readonly string[];
  /**
   * Open mode only (v1.2.3): commands listed above the notes. All of them
   * while the box is empty, the best few once something is typed.
   */
  commands?: readonly Command[];
  onRun?: (command: Command) => void;
  /** Open mode: after a deleted chat or note was restored from here (v1.3.5). */
  onRestored?: (item: Deleted) => void;
}

/** Commands shown under a typed query, above the notes. */
const MAX_COMMANDS = 5;
/** Recently deleted items listed (before typing, and among the matches). */
const MAX_DELETED = 3;

/** Recent notes listed in attach mode before anything is typed. */
const RECENT_NOTES = 8;

/** How long typing must pause before searching. */
const SEARCH_DELAY_MS = 120;

/**
 * Ctrl+K: every command, and full-text search over every note, from
 * anywhere in Kelume. Every word typed must appear (as a word or the start
 * of one); titles count more than text. Arrow keys move, Enter opens or
 * runs, Escape closes.
 */
export function SearchPalette({
  onOpen,
  onClose,
  mode = "open",
  skip = [],
  commands = [],
  onRun,
  onRestored,
}: Props) {
  const attach = mode === "attach";
  const title = attach ? "Attach a note" : "Search notes and commands";
  const verb = attach ? "attaches" : "opens";
  const ref = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  /** Null until the user moves: the first command or note. */
  const [active, setActive] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<SearchHit[] | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    api.folders().then(setFolders, () => undefined);
    return () => {
      dialog?.close();
    };
  }, []);

  useEffect(() => {
    if (!attach) return;
    api.notes().then(
      (notes) => {
        setRecent(notes.slice(0, RECENT_NOTES + skip.length).map((note) => ({ note, snippet: "" })));
      },
      (e: unknown) => {
        setError(toUiError(e).message);
      },
    );
    // Listed once, when the picker opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attach]);

  useEffect(() => {
    if (!query.trim()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .searchNotes(query)
        .then((found) => {
          if (cancelled) return;
          setHits(found);
          setActive(null);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(toUiError(e).message);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // Results stay hidden while the box is empty, except recent notes when attaching.
  const found = query.trim() ? hits : recent;
  const shown = found?.filter((h) => !skip.includes(h.note.id)).slice(0, query.trim() ? undefined : RECENT_NOTES) ?? null;
  const typed = query.trim();
  const commandRows = attach ? [] : typed ? rankByName(commands, typed, commandNames).slice(0, MAX_COMMANDS) : commands;
  const gone = useRecentlyDeleted(!attach);
  const deletedRows = attach ? [] : (typed ? rankByName(gone, typed, (d) => [d.title]) : gone).slice(0, MAX_DELETED);
  // Before typing, the recently deleted sit at the top where they can be
  // seen, and the highlight still starts below them; after typing they are last.
  const above = typed ? 0 : deletedRows.length;
  const rest: Row[] = [
    ...commandRows.map((command) => ({ kind: "command" as const, command })),
    ...(shown ?? []).map((hit) => ({ kind: "note" as const, hit })),
  ];
  const restored: Row[] = deletedRows.map((item) => ({ kind: "deleted" as const, item }));
  const rows: Row[] = typed ? [...rest, ...restored] : [...restored, ...rest];
  const picked = active ?? (rest.length ? above : 0);
  const current = rows.length ? Math.min(picked, rows.length - 1) : 0;
  const words = query.split(/\s+/).filter(Boolean);
  const folderName = (id: string | null) => folders.find((f) => f.id === id)?.name;

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (!rows.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((current + 1) % rows.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((current - 1 + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[current];
      if (row) choose(row);
    }
  }

  function choose(row: Row) {
    if (row.kind === "command") onRun?.(row.command);
    else if (row.kind === "note") onOpen(row.hit.note);
    else restore(row.item);
  }

  function restore(item: Deleted) {
    restoreDeleted(item).then(
      () => {
        onRestored?.(item);
      },
      (e: unknown) => {
        setError(toUiError(e).message);
      },
    );
  }

  const optionId = (i: number) => `${listId}-${String(i)}`;
  const deletedOptions = deletedRows.map((item, n) => {
    const i = (typed ? rest.length : 0) + n;
    return (
      <li
        key={`deleted-${item.id}`}
        id={optionId(i)}
        role="option"
        aria-selected={i === current}
        className="palette-hit palette-deleted"
        onMouseEnter={() => {
          setActive(i);
        }}
        onClick={() => {
          restore(item);
        }}
      >
        <span className="palette-hit-title">
          <span className="palette-kind mono" data-kind={item.kind}>
            Restore {item.kind}
          </span>
          {item.title}
        </span>
        <span className="palette-hit-meta mono">deleted {shortDate(item.trashedAt)}</span>
      </li>
    );
  });
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="palette-field">
        <span className="label" aria-hidden="true">
          {title}
        </span>
        <input
          className="palette-input"
          type="search"
          role="combobox"
          aria-label={title}
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={rows.length ? optionId(current) : undefined}
          placeholder={attach ? "Words from a title or text" : "Words from a note, or a command"}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(null);
          }}
          onKeyDown={onKey}
        />
      </div>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      <ul
        id={listId}
        className="palette-results"
        role="listbox"
        aria-label={attach ? "Matching notes" : "Commands and matching notes"}
      >
        {!typed && deletedOptions}
        {commandRows.map((command, n) => {
          const i = above + n;
          return (
          <li
            key={`command-${command.id}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === current}
            className="palette-hit palette-command"
            onMouseEnter={() => {
              setActive(i);
            }}
            onClick={() => {
              onRun?.(command);
            }}
          >
            <span className="palette-hit-title">
              <span className="palette-kind mono" data-kind="command">
                Do
              </span>
              {command.label}
            </span>
            {command.shortcut && <kbd className="palette-hit-meta mono">{command.shortcut}</kbd>}
          </li>
          );
        })}
        {shown?.map((hit, n) => {
          const i = above + commandRows.length + n;
          return (
            <li
              key={hit.note.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === current}
              className="palette-hit"
              onMouseEnter={() => {
                setActive(i);
              }}
              onClick={() => {
                onOpen(hit.note);
              }}
            >
              <span className="palette-hit-title">
                <Highlight text={hit.note.title} words={words} />
              </span>
              <span className="palette-hit-meta mono">
                {folderName(hit.note.folderId) ?? "No folder"} · {shortDate(hit.note.updatedAt)}
              </span>
              {hit.snippet && (
                <span className="palette-hit-snippet">
                  <Highlight text={hit.snippet} words={words} />
                </span>
              )}
            </li>
          );
        })}
        {Boolean(typed) && deletedOptions}
      </ul>
      <p className="palette-foot mono hint" aria-live="polite">
        {shown === null
          ? attach
            ? `Type to search every note · Enter ${verb} · Esc closes`
            : typed
              ? "Searching notes…"
              : "Every command · type to search notes too · F1 lists shortcuts"
          : shown.length === 0
            ? query.trim()
              ? commandRows.length
                ? `${String(commandRows.length)} ${commandRows.length === 1 ? "command" : "commands"} · no note contains every word`
                : deletedRows.length
                  ? `No command or note matches “${query.trim()}” · Enter restores from the trash`
                  : `No command or note matches “${query.trim()}”.`
              : "No notes to attach yet. Write one in Notes first."
            : query.trim()
              ? `${String(shown.length)} ${shown.length === 1 ? "note" : "notes"} · ↑↓ to move · Enter ${verb}`
              : `Recent notes · type to search · ↑↓ to move · Enter ${verb}`}
      </p>
    </dialog>
  );
}

type Row =
  | { kind: "command"; command: Command }
  | { kind: "note"; hit: SearchHit }
  | { kind: "deleted"; item: Deleted };

function commandNames(command: Command): string[] {
  return [command.label, ...(command.keywords ?? [])];
}

/** Marks the start of each word that begins with a searched word. */
function Highlight({ text, words }: { text: string; words: string[] }) {
  const terms = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${escaped.join("|")})`, "giu");
  const parts = text.split(pattern);
  return (
    <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>))}</>
  );
}

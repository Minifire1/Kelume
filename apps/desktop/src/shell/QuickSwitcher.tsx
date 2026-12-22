import { useEffect, useId, useMemo, useRef, useState } from "react";

import { api, toUiError } from "../api/client";
import { shortDate } from "../chat/format";
import { rankByName } from "../lib/match";
import { restoreDeleted, useRecentlyDeleted, type Deleted } from "../organize/deleted";
import { ColorMark, TagLine } from "../organize/marks";
import { useLabels } from "../organize/labels";

export interface SwitchTarget {
  kind: "chat" | "note";
  id: string;
  title: string;
  updatedAt: string;
  /** In the trash: picking it restores it first (v1.3.5). */
  deleted?: Deleted;
}

interface Props {
  onOpen: (target: SwitchTarget) => void;
  onClose: () => void;
}

/** Listed before anything is typed. */
const RECENT = 12;
/** Most shown for a typed name. */
const MAX_SHOWN = 40;
/** Recently deleted items listed (before typing, and among the matches). */
const MAX_DELETED = 3;

/**
 * Ctrl+O (v1.2.3): jump to any chat or note by its name. Matches titles
 * only (Ctrl+K searches inside notes). Arrow keys move, Enter opens.
 */
export function QuickSwitcher({ onOpen, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const labels = useLabels();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SwitchTarget[] | null>(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    let cancelled = false;
    Promise.all([api.conversations(""), api.notes()])
      .then(([chats, notes]) => {
        if (cancelled) return;
        const all: SwitchTarget[] = [
          ...chats.map((c) => ({
            kind: "chat" as const,
            id: c.id,
            title: c.title,
            updatedAt: c.updatedAt,
          })),
          ...notes.map((n) => ({
            kind: "note" as const,
            id: n.id,
            title: n.title,
            updatedAt: n.updatedAt,
          })),
        ];
        all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setItems(all);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toUiError(e).message);
      });
    return () => {
      cancelled = true;
      dialog?.close();
    };
  }, []);

  const typed = query.trim();
  const deleted = useRecentlyDeleted(true);
  const listed = useMemo(() => {
    if (!items) return null;
    // Pinned items come first, then the most recent (v1.3.0). Typing also
    // matches a tag: "#work" or "work".
    // Archived items (v1.3.4) are left out until a name is typed, and then
    // come after everything else.
    if (!typed) {
      const live = items.filter((i) => !labels.archived(i.kind, i.id));
      const pinned = live
        .filter((i) => labels.get(i.kind, i.id)?.pinnedAt)
        .sort((a, b) => (labels.get(b.kind, b.id)?.pinnedAt ?? "").localeCompare(labels.get(a.kind, a.id)?.pinnedAt ?? ""));
      const others = live.filter((i) => !labels.get(i.kind, i.id)?.pinnedAt);
      return [...pinned, ...others].slice(0, Math.max(RECENT, pinned.length));
    }
    const found = rankByName(items, typed, (item) => [
      item.title,
      ...(labels.get(item.kind, item.id)?.tags.map((t) => `#${t}`) ?? []),
    ]);
    return [
      ...found.filter((i) => !labels.archived(i.kind, i.id)),
      ...found.filter((i) => labels.archived(i.kind, i.id)),
    ].slice(0, MAX_SHOWN);
  }, [items, typed, labels]);

  // Recently deleted come last, so Enter never restores something by surprise.
  const shown = useMemo(() => {
    if (!listed) return null;
    const gone = typed ? rankByName(deleted, typed, (d) => [d.title]) : deleted;
    return [
      ...listed,
      ...gone.slice(0, MAX_DELETED).map((d) => ({ kind: d.kind, id: d.id, title: d.title, updatedAt: d.trashedAt, deleted: d })),
    ] as SwitchTarget[];
  }, [listed, deleted, typed]);

  function choose(target: SwitchTarget) {
    if (!target.deleted) {
      onOpen(target);
      return;
    }
    restoreDeleted(target.deleted).then(
      () => {
        onOpen(target);
      },
      (e: unknown) => {
        setError(toUiError(e).message);
      },
    );
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (!shown?.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % shown.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = shown[Math.min(active, shown.length - 1)];
      if (target) choose(target);
    }
  }

  const optionId = (i: number) => `${listId}-${String(i)}`;
  const current = shown?.length ? Math.min(active, shown.length - 1) : 0;
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Go to a chat or note"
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
          Go to a chat or note
        </span>
        <input
          className="palette-input"
          type="search"
          role="combobox"
          aria-label="Go to a chat or note"
          aria-expanded={Boolean(shown?.length)}
          aria-controls={listId}
          aria-activedescendant={shown?.length ? optionId(current) : undefined}
          placeholder="Name of a chat or note"
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </div>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      <ul id={listId} className="palette-results" role="listbox" aria-label="Chats and notes">
        {shown?.map((item, i) => (
          <li
            key={`${item.kind}-${item.id}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === current}
            className="palette-hit"
            onMouseEnter={() => {
              setActive(i);
            }}
            onClick={() => {
              choose(item);
            }}
          >
            <span className="palette-hit-title">
              <span className="palette-kind mono" data-kind={item.kind}>
                {item.kind === "chat" ? "Chat" : "Note"}
              </span>
              <ColorMark labels={labels.get(item.kind, item.id)} />
              {item.title}
              {item.deleted ? (
                <span className="palette-pin mono"> · deleted · Enter restores</span>
              ) : labels.archived(item.kind, item.id) ? (
                <span className="palette-pin mono"> · archived</span>
              ) : labels.get(item.kind, item.id)?.pinnedAt ? (
                <span className="palette-pin mono"> · pinned</span>
              ) : null}
            </span>
            <span className="palette-hit-meta mono">
              <TagLine labels={labels.get(item.kind, item.id)} />
              {shortDate(item.updatedAt)}
            </span>
          </li>
        ))}
      </ul>
      <p className="palette-foot mono hint" aria-live="polite">
        {shown === null
          ? error
            ? "Chats and notes could not be listed."
            : "Listing chats and notes…"
          : shown.length === 0
            ? typed
              ? `No chat or note is called “${typed}”. Ctrl+K searches inside notes.`
              : "No chats or notes yet."
            : typed
              ? `${String(shown.length)} found · ↑↓ to move · Enter opens`
              : "Most recent · type a name · ↑↓ to move · Enter opens"}
      </p>
    </dialog>
  );
}

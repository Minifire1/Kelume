import { useState, type DragEvent } from "react";

import type { Conversation } from "../api/client";
import { ChatGroupHeader } from "./ChatGroupHeader";
import { ChatListSort } from "./ChatListSort";
import { ItemMenu } from "../organize/ItemMenu";
import { ListFilter } from "../organize/ListFilter";
import { isFiltering, organize, useLabels, type LabelFilter } from "../organize/labels";
import { useListMemory } from "../organize/listMemory";
import { ColorMark, TagLine } from "../organize/marks";
import { SelectionBar } from "../organize/SelectionBar";
import { useSelection } from "../organize/selection";
import { shortDate } from "./format";
import { DEFAULT_CHAT_LIST, applyView, isFiltered, modelLabel, readChatList, type ListView } from "./listView";

interface Props {
  conversations: Conversation[];
  query: string;
  onQuery: (query: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Conversations with a reply being written right now. */
  busyIds: ReadonlySet<string>;
  /** The chat trash (v1.3.2), at the foot of the list like the notes trash. */
  trashCount: number;
  trashOpen: boolean;
  onOpenTrash: () => void;
  /** Chats the selection bar moved to the trash. */
  onTrashed: (ids: string[]) => void;
}

export function ConversationList({
  conversations,
  query,
  onQuery,
  selectedId,
  onSelect,
  onNew,
  busyIds,
  trashCount,
  trashOpen,
  onOpenTrash,
  onTrashed,
}: Props) {
  const labels = useLabels();
  // Sort, filters and folded groups, kept between starts (v1.3.3).
  const [saved, remember] = useListMemory("chats", DEFAULT_CHAT_LIST, readChatList);
  const view = saved.view;
  // A saved tag that no longer exists filters nothing.
  const tagKnown = saved.tag !== null && labels.tags.some((t) => t.name.toLowerCase() === saved.tag?.toLowerCase());
  const filter: LabelFilter = { tag: tagKnown ? saved.tag : null, color: saved.color };
  const setFilter = (next: LabelFilter) => {
    remember((s) => ({ ...s, tag: next.tag, color: next.color }));
  };
  const setView = (next: ListView) => {
    remember((s) => ({ ...s, view: next }));
  };
  const closed = new Set(saved.closed);
  const fold = (groupId: string) => {
    remember((s) => ({
      ...s,
      closed: s.closed.includes(groupId) ? s.closed.filter((g) => g !== groupId) : [...s.closed, groupId],
    }));
  };
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);

  const viewed = applyView(conversations, view);
  const { pinned, rest } = organize(viewed, "chat", labels.get, filter);
  const narrowed = isFiltering(filter) || isFiltered(view) || query.trim() !== "";
  // Groups by name; while filtering or searching, only groups with a match show.
  const known = new Set(labels.groups.map((g) => g.id));
  const groupOf = (c: Conversation) => {
    const g = labels.get("chat", c.id)?.group ?? null;
    return g !== null && known.has(g) ? g : null;
  };
  const grouped = labels.groups
    .map((group) => ({ group, chats: rest.filter((c) => groupOf(c) === group.id) }))
    .filter((g) => g.chats.length > 0 || !narrowed);
  const loose = rest.filter((c) => groupOf(c) === null);
  // Top to bottom as listed (folded groups hide their chats), for Shift runs.
  const shown = [...pinned, ...grouped.flatMap((g) => (closed.has(g.group.id) ? [] : g.chats)), ...loose];
  const matching = pinned.length + rest.length;
  const selection = useSelection(shown.map((c) => c.id));
  const picking = selection.active;

  const dropTarget = (target: string, groupId: string | null) => ({
    "data-drop": dropOn === target ? "true" : undefined,
    onDragOver: (e: DragEvent) => {
      if (dragging === null) return;
      e.preventDefault();
      setDropOn(target);
    },
    onDragLeave: () => {
      setDropOn((d) => (d === target ? null : d));
    },
    onDrop: (e: DragEvent) => {
      if (dragging === null) return;
      e.preventDefault();
      const id = dragging;
      setDragging(null);
      setDropOn(null);
      if (groupOf({ id } as Conversation) !== groupId) void labels.moveToGroup([id], groupId);
    },
  });

  const row = (c: Conversation) => (
    <li key={c.id} className="item-row" data-picked={picking && selection.has(c.id) ? "true" : undefined}>
      <button
        type="button"
        className="conversation-item"
        draggable={!picking}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", c.title);
          setDragging(c.id);
        }}
        onDragEnd={() => {
          setDragging(null);
          setDropOn(null);
        }}
        aria-current={!picking && !trashOpen && c.id === selectedId ? "true" : undefined}
        role={picking ? "checkbox" : undefined}
        aria-checked={picking ? selection.has(c.id) : undefined}
        onClick={(e) => {
          // Ctrl+click starts picking; while picking a click picks, Shift picks a run.
          if (picking || e.ctrlKey || e.metaKey) selection.toggle(c.id, e.shiftKey);
          else onSelect(c.id);
        }}
      >
        {picking && <span className="pick-box" aria-hidden="true" />}
        <span className="conversation-text">
          <span className="conversation-title" id={`title-chat-${c.id}`}>
            <ColorMark labels={labels.get("chat", c.id)} />
            {c.title}
          </span>
          <TagLine labels={labels.get("chat", c.id)} />
        </span>
        <span className="conversation-meta mono">
          {busyIds.has(c.id) ? <span className="busy-dot" aria-label="writing" /> : null}
          {view.sort === "model" && c.model ? `${modelLabel(c)} · ` : ""}
          {shortDate(c.updatedAt)}
        </span>
      </button>
      {!picking && <ItemMenu kind="chat" id={c.id} title={c.title} titleId={`title-chat-${c.id}`} />}
    </li>
  );
  return (
    <div
      className="conversations"
      onKeyDown={(e) => {
        if (picking && e.key === "Escape") {
          e.preventDefault();
          selection.stop();
        }
      }}
    >
      <div className="conversations-tools">
        <input
          type="search"
          className="field"
          placeholder="Search titles"
          aria-label="Search conversation titles"
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
          }}
        />
        <button
          type="button"
          className="new-conversation"
          aria-current={selectedId === null ? "true" : undefined}
          aria-keyshortcuts="Control+N"
          onClick={onNew}
        >
          <span>New conversation</span>
          <span className="nav-shortcut mono" aria-hidden="true">
            Ctrl N
          </span>
        </button>
      </div>
      {picking ? (
        <SelectionBar kind="chat" selection={selection} shown={shown.length} onTrashed={onTrashed} />
      ) : (
        matching > 0 && (
          <button type="button" className="link-button list-select" onClick={selection.start}>
            Select
          </button>
        )
      )}
      <ListFilter kind="chat" filter={filter} onChange={setFilter} ids={conversations.map((c) => c.id)} />
      {conversations.length > 0 || isFiltered(view) ? (
        <ChatListSort conversations={conversations} view={view} onView={setView} shown={matching} />
      ) : null}
      {matching === 0 && grouped.length === 0 ? (
        <p className="conversations-empty hint">
          {conversations.length > 0 && (isFiltering(filter) || isFiltered(view))
            ? "No conversation matches these filters."
            : query.trim()
              ? `No titles contain “${query.trim()}”.`
              : "Conversations you start appear here."}
        </p>
      ) : (
        <div className="conversation-groups">
          {pinned.length > 0 && (
            <>
              <h2 className="list-group-label label">Pinned</h2>
              <ul className="conversation-list pinned-list" aria-label="Pinned conversations">
                {pinned.map(row)}
              </ul>
            </>
          )}
          {grouped.map(({ group, chats }) => (
            <section key={group.id} className="chat-group" aria-label={`Group ${group.name}`}>
              <ChatGroupHeader
                group={group}
                shown={chats.length}
                open={!closed.has(group.id)}
                onToggle={() => {
                  fold(group.id);
                }}
                drop={dropTarget(`group:${group.id}`, group.id)}
              />
              {!closed.has(group.id) &&
                (chats.length > 0 ? (
                  <ul className="conversation-list" aria-label={`Conversations in ${group.name}`}>
                    {chats.map(row)}
                  </ul>
                ) : (
                  <p className="chat-group-empty hint">Empty. Move a chat here from its ⋯ menu, or drag it.</p>
                ))}
            </section>
          ))}
          {(pinned.length > 0 || grouped.length > 0) && (loose.length > 0 || dragging !== null) && (
            <h2 className="list-group-label label" {...dropTarget("loose", null)}>
              Conversations
            </h2>
          )}
          {loose.length > 0 && (
            <ul className="conversation-list" aria-label="Conversations">
              {loose.map(row)}
            </ul>
          )}
        </div>
      )}
      <button
        type="button"
        className="conversation-item notes-trash"
        aria-current={trashOpen ? "true" : undefined}
        onClick={onOpenTrash}
      >
        <span className="conversation-title">Trash</span>
        <span className="conversation-meta mono">{trashCount > 0 ? trashCount : ""}</span>
      </button>
    </div>
  );
}

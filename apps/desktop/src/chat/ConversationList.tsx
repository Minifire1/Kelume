import { useState } from "react";

import type { Conversation } from "../api/client";
import { ChatListSort } from "./ChatListSort";
import { ItemMenu } from "../organize/ItemMenu";
import { ListFilter } from "../organize/ListFilter";
import { isFiltering, NO_FILTER, organize, useLabels, type LabelFilter } from "../organize/labels";
import { ColorMark, TagLine } from "../organize/marks";
import { SelectionBar } from "../organize/SelectionBar";
import { useSelection } from "../organize/selection";
import { shortDate } from "./format";
import { DEFAULT_VIEW, applyView, isFiltered, modelLabel, type ListView } from "./listView";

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
  const [filter, setFilter] = useState<LabelFilter>(NO_FILTER);
  const [view, setView] = useState<ListView>(DEFAULT_VIEW);
  const viewed = applyView(conversations, view);
  const { pinned, rest } = organize(viewed, "chat", labels.get, filter);
  const shown = [...pinned, ...rest];
  const selection = useSelection(shown.map((c) => c.id));
  const picking = selection.active;
  const row = (c: Conversation) => (
    <li key={c.id} className="item-row" data-picked={picking && selection.has(c.id) ? "true" : undefined}>
      <button
        type="button"
        className="conversation-item"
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
        shown.length > 0 && (
          <button type="button" className="link-button list-select" onClick={selection.start}>
            Select
          </button>
        )
      )}
      <ListFilter kind="chat" filter={filter} onChange={setFilter} ids={conversations.map((c) => c.id)} />
      {conversations.length > 0 || isFiltered(view) ? (
        <ChatListSort conversations={conversations} view={view} onView={setView} shown={shown.length} />
      ) : null}
      {shown.length === 0 ? (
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
              {rest.length > 0 && <h2 className="list-group-label label">Conversations</h2>}
            </>
          )}
          {rest.length > 0 && (
            <ul className="conversation-list" aria-label="Conversations">
              {rest.map(row)}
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

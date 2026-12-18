import { useState } from "react";

import type { Conversation } from "../api/client";
import { ChatListSort } from "./ChatListSort";
import { ItemMenu } from "../organize/ItemMenu";
import { ListFilter } from "../organize/ListFilter";
import { isFiltering, NO_FILTER, organize, useLabels, type LabelFilter } from "../organize/labels";
import { ColorMark, TagLine } from "../organize/marks";
import { shortDate } from "./format";
import {
  DEFAULT_VIEW,
  applyView,
  isFiltered,
  modelLabel,
  type ListView,
} from "./listView";

interface Props {
  conversations: Conversation[];
  query: string;
  onQuery: (query: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Conversations with a reply being written right now. */
  busyIds: ReadonlySet<string>;
}

export function ConversationList({ conversations, query, onQuery, selectedId, onSelect, onNew, busyIds }: Props) {
  const labels = useLabels();
  const [filter, setFilter] = useState<LabelFilter>(NO_FILTER);
  const [view, setView] = useState<ListView>(DEFAULT_VIEW);
  const viewed = applyView(conversations, view);
  const { pinned, rest } = organize(viewed, "chat", labels.get, filter);
  const shown = [...pinned, ...rest];
  const row = (c: Conversation) => (
    <li key={c.id} className="item-row">
      <button
        type="button"
        className="conversation-item"
        aria-current={c.id === selectedId ? "true" : undefined}
        onClick={() => {
          onSelect(c.id);
        }}
      >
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
      <ItemMenu kind="chat" id={c.id} title={c.title} titleId={`title-chat-${c.id}`} />
    </li>
  );
  return (
    <div className="conversations">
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
      <ListFilter kind="chat" filter={filter} onChange={setFilter} ids={conversations.map((c) => c.id)} />
      {conversations.length > 0 || isFiltered(view) ? (
        <ChatListSort conversations={conversations} view={view} onView={setView} shown={viewed.length} />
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
    </div>
  );
}

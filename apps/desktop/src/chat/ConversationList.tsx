import { useState } from "react";

import type { Conversation } from "../api/client";
import { ChatListSort } from "./ChatListSort";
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

export function ConversationList({
  conversations,
  query,
  onQuery,
  selectedId,
  onSelect,
  onNew,
  busyIds,
}: Props) {
  const [view, setView] = useState<ListView>(DEFAULT_VIEW);
  const shown = applyView(conversations, view);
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
      {conversations.length > 0 || isFiltered(view) ? (
        <ChatListSort
          conversations={conversations}
          view={view}
          onView={setView}
          shown={shown.length}
        />
      ) : null}
      {shown.length === 0 ? (
        <p className="conversations-empty hint">
          {conversations.length > 0
            ? "No conversation matches these filters."
            : query.trim()
              ? `No titles contain “${query.trim()}”.`
              : "Conversations you start appear here."}
        </p>
      ) : (
        <ul className="conversation-list" aria-label="Conversations">
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="conversation-item"
                aria-current={c.id === selectedId ? "true" : undefined}
                onClick={() => {
                  onSelect(c.id);
                }}
              >
                <span className="conversation-title">{c.title}</span>
                <span className="conversation-meta mono">
                  {busyIds.has(c.id) ? (
                    <span className="busy-dot" aria-label="writing" />
                  ) : null}
                  {view.sort === "model" && c.model
                    ? `${modelLabel(c)} · `
                    : ""}
                  {shortDate(c.updatedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

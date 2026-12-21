import { useState } from "react";

import { api, toUiError, type Conversation } from "../api/client";
import { savedAt } from "../notes/time";
import { deletesIn, retentionLine, useRetention } from "../organize/retention";
import { useApproval } from "../permissions/ApprovalProvider";

interface Props {
  conversations: Conversation[];
  /** After any change, so the lists reload. */
  onChanged: () => void;
}

/**
 * Conversations moved to the trash (v1.3.2). They keep their messages,
 * pins and tags and can be restored for 30 days; then they are deleted for
 * good on their own. Deleting for good sooner asks first.
 */
export function ChatTrashView({ conversations, onChanged }: Props) {
  const withApproval = useApproval();
  const retention = useRetention();
  const [error, setError] = useState<string | null>(null);

  async function attempt(run: () => Promise<unknown>) {
    setError(null);
    try {
      await run();
      onChanged();
    } catch (e) {
      setError(toUiError(e).message);
    }
  }

  return (
    <section className="trash" aria-labelledby="chat-trash-heading">
      <div className="trash-head">
        <div>
          <span className="label">Chat</span>
          <h2 id="chat-trash-heading" className="chat-title">
            Trash
          </h2>
        </div>
        {conversations.length > 0 && (
          <span className="trash-head-actions">
            <button
              type="button"
              className="button"
              onClick={() => void attempt(() => api.restoreItems("chat", conversations.map((c) => c.id)))}
            >
              Restore all
            </button>
            <button
              type="button"
              className="button button-quiet button-danger"
              onClick={() => void attempt(() => withApproval(() => api.emptyChatTrash()))}
            >
              Empty trash
            </button>
          </span>
        )}
      </div>
      <p className="trash-rule hint">{retentionLine(retention)}</p>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      {conversations.length === 0 ? (
        <div className="empty-state trash-empty">
          <p>The trash is empty. Conversations you move to the trash stay here, with their messages, until then.</p>
        </div>
      ) : (
        <ul className="trash-list" aria-label="Conversations in the trash">
          {conversations.map((c) => (
            <li key={c.id} className="trash-item">
              <span className="trash-title">{c.title}</span>
              <span className="trash-when mono">
                Trashed {c.trashedAt ? savedAt(c.trashedAt) : ""}
                {c.trashedAt && retention ? ` · ${deletesIn(c.trashedAt, retention)}` : ""}
              </span>
              <span className="trash-actions">
                <button
                  type="button"
                  className="button"
                  aria-label={`Restore ${c.title}`}
                  onClick={() => void attempt(() => api.restoreItems("chat", [c.id]))}
                >
                  Restore
                </button>
                <button
                  type="button"
                  className="button button-quiet button-danger"
                  aria-label={`Delete ${c.title} for good`}
                  onClick={() => void attempt(() => withApproval(() => api.deleteConversation(c.id)))}
                >
                  Delete for good
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

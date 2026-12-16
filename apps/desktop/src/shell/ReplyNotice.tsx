import { useEffect } from "react";

/** How long the notice stays before it fades away on its own. */
export const NOTICE_MS = 6000;

interface Props {
  title: string;
  onOpen: () => void;
  onDismiss: () => void;
}

/**
 * A small notice in the corner when a reply finishes while Chat is not on
 * screen (v1.2.2). Select it to open the chat; it goes away by itself.
 * Announced politely to screen readers; never takes focus.
 */
export function ReplyNotice({ title, onOpen, onDismiss }: Props) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, NOTICE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [title, onDismiss]);

  return (
    <div className="reply-notice" role="status">
      <button type="button" className="reply-notice-open" onClick={onOpen}>
        <span className="label">Reply ready</span>
        <span className="reply-notice-title">{title}</span>
      </button>
      <button type="button" className="reply-notice-close" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

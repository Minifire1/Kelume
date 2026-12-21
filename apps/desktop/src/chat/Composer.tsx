import { useEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";

import { SearchPalette } from "../notes/SearchPalette";
import { TagText } from "../organize/marks";
import { splitQuickTags } from "../organize/quickTag";

/** A note attached to the message being written. */
export interface NoteRef {
  id: string;
  title: string;
}

/** Most notes on one message; the core enforces the same limit. */
export const MAX_ATTACHED_NOTES = 10;

interface Props {
  /** A reply is being written in this conversation. */
  busy: boolean;
  /** Why sending is not possible right now, or null when it is. */
  blockedReason: string | null;
  onSend: (text: string, notes: NoteRef[], searchChats: boolean) => Promise<boolean>;
  onStop: () => void;
  /** A note to attach, sent from the Notes section; `seq` changes per request. */
  incoming?: { note: NoteRef; seq: number } | null;
  /** The message goes to a cloud model, which shows the consent screen first. */
  cloud?: boolean;
}

export function Composer({ busy, blockedReason, onSend, onStop, incoming = null, cloud = false }: Props) {
  const [text, setText] = useState("");
  const [notes, setNotes] = useState<NoteRef[]>([]);
  /** Search the user's other chats for this message and send what is found with it. */
  const [searchChats, setSearchChats] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const canSend = !busy && !sending && blockedReason === null && text.trim().length > 0;
  const full = notes.length >= MAX_ATTACHED_NOTES;
  // #tags at the end become the chat's tags when it is sent (v1.3.3).
  const quickTags = splitQuickTags(text).tags;

  const incomingSeq = incoming?.seq;
  useEffect(() => {
    if (!incoming) return;
    attach(incoming.note);
    input.current?.focus();
    // Only a new request (a new seq) adds the note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSeq]);

  function attach(note: NoteRef) {
    setNotes((current) =>
      current.some((n) => n.id === note.id) || current.length >= MAX_ATTACHED_NOTES ? current : [...current, note],
    );
  }

  async function submit(event?: SyntheticEvent) {
    event?.preventDefault();
    if (!canSend) return;
    // Clear the box at once, as the message moves to the transcript, rather
    // than when the reply finishes.
    const sent = text;
    const sentNotes = notes;
    const searched = searchChats;
    setText("");
    setNotes([]);
    // A search is asked for one message at a time.
    setSearchChats(false);
    setSending(true);
    const accepted = await onSend(sent, sentNotes, searched);
    setSending(false);
    // The core refused it, so nothing was saved: put the text, notes and
    // search back unless something new has been typed meanwhile, so nothing
    // is lost.
    if (!accepted) {
      setText((current) => (current === "" ? sent : current));
      setNotes((current) => (current.length === 0 ? sentNotes : current));
      setSearchChats((current) => current || searched);
    }
    input.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape" && busy) {
      event.preventDefault();
      onStop();
    }
  }

  return (
    <form className="composer" onSubmit={(e) => void submit(e)}>
      {notes.length > 0 && (
        <ul className="attachments" aria-label="Attached notes">
          {notes.map((n) => (
            <li key={n.id} className="attachment">
              <span className="label attachment-kind">Note</span>
              <span className="attachment-title">{n.title || "Untitled"}</span>
              <button
                type="button"
                className="attachment-remove"
                aria-label={`Remove the note “${n.title || "Untitled"}”`}
                onClick={() => {
                  setNotes((current) => current.filter((c) => c.id !== n.id));
                  input.current?.focus();
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-field">
        <textarea
          ref={input}
          className="composer-input"
          aria-label="Message"
          placeholder="Write a message"
          rows={2}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="composer-bar">
        <span className="composer-hint mono">
          {blockedReason === null && !busy && quickTags.length > 0 ? (
            <span className="quick-tags" aria-live="polite">
              Tags this chat
              {quickTags.map((t) => (
                <TagText key={t.toLowerCase()} name={t} />
              ))}
              · not sent
            </span>
          ) : null}
          {blockedReason === null && !busy && quickTags.length > 0
            ? null
            : blockedReason ??
            (busy
              ? "Esc stops the reply"
              : searchChats
                ? cloud
                  ? "Searches your other chats on this PC first; you see what was found before anything is sent"
                  : "Searches your other chats first and sends what it finds with this message"
                : notes.length > 0
                ? `${String(notes.length)} ${notes.length === 1 ? "note goes" : "notes go"} with this message · Enter sends`
                : "Enter sends · Shift+Enter adds a line")}
        </span>
        <button
          ref={attachButton}
          type="button"
          className="button button-quiet"
          disabled={full}
          title={full ? `At most ${String(MAX_ATTACHED_NOTES)} notes per message` : undefined}
          onClick={() => {
            setPicking(true);
          }}
        >
          Attach note
        </button>
        <button
          type="button"
          className="button button-quiet composer-toggle"
          aria-pressed={searchChats}
          title="Search your other chats for this message, and send the best matches with it"
          onClick={() => {
            setSearchChats((on) => !on);
            input.current?.focus();
          }}
        >
          Search my chats
        </button>
        {busy ? (
          <button type="button" className="button" onClick={onStop}>
            Stop generating
          </button>
        ) : (
          <button type="submit" className="button button-primary" disabled={!canSend} data-sound="none">
            Send
          </button>
        )}
      </div>
      {picking && (
        <SearchPalette
          mode="attach"
          skip={notes.map((n) => n.id)}
          onClose={() => {
            setPicking(false);
            attachButton.current?.focus();
          }}
          onOpen={(note) => {
            setPicking(false);
            attach({ id: note.id, title: note.title });
            input.current?.focus();
          }}
        />
      )}
    </form>
  );
}

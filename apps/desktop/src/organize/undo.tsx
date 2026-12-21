import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { api, toUiError, type ItemKind } from "../api/client";

/** Sent on `window` after chats or notes came back out of the trash, so lists reload. */
export const ITEMS_RESTORED = "kelume:items-restored";

/** How long the undo notice stays, unless the pointer or focus is on it. */
export const UNDO_MS = 10_000;

interface Offer {
  kind: ItemKind;
  ids: string[];
  message: string;
  seq: number;
}

/** `message` replaces the usual "3 notes moved to the trash". */
type OfferUndo = (kind: ItemKind, ids: string[], message?: string) => void;

const Context = createContext<OfferUndo>(() => undefined);

/** Call after moving chats or notes to the trash: shows "Undo" for a few seconds. */
export function useOfferUndo(): OfferUndo {
  return useContext(Context);
}

function trashedMessage(kind: ItemKind, n: number): string {
  const what = kind === "chat" ? (n === 1 ? "conversation" : "conversations") : n === 1 ? "note" : "notes";
  return `${n === 1 ? "1" : String(n)} ${what} moved to the trash`;
}

/**
 * The undo for moving to the trash (v1.3.2). One notice at a time, in the
 * corner like the reply notice; a newer move replaces it. Ctrl+Z undoes
 * while it shows, unless the cursor is in a text field (where Ctrl+Z edits
 * the text). Everything also stays in the trash for 30 days.
 */
export function UndoProvider({ children }: { children: ReactNode }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const seq = useRef(0);

  const offerUndo = useCallback<OfferUndo>((kind, ids, message) => {
    if (ids.length === 0) return;
    seq.current += 1;
    setError(null);
    setOffer({ kind, ids, message: message ?? trashedMessage(kind, ids.length), seq: seq.current });
  }, []);

  const dismiss = useCallback(() => {
    setOffer(null);
    setError(null);
  }, []);

  const undo = useCallback(async (which: Offer) => {
    try {
      await api.restoreItems(which.kind, which.ids);
      window.dispatchEvent(new CustomEvent(ITEMS_RESTORED, { detail: { kind: which.kind, ids: which.ids } }));
      setOffer((current) => (current?.seq === which.seq ? null : current));
    } catch (e) {
      setError(toUiError(e).message);
    }
  }, []);

  useEffect(() => {
    if (!offer || held || error) return;
    const timer = window.setTimeout(dismiss, UNDO_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [offer, held, error, dismiss]);

  useEffect(() => {
    if (!offer) return;
    function onKey(event: KeyboardEvent) {
      if (!offer || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      if (event.key.toLowerCase() !== "z") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      void undo(offer);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [offer, undo]);

  return (
    <Context.Provider value={offerUndo}>
      {children}
      {offer && (
        <div
          className="reply-notice undo-notice"
          role="status"
          onMouseEnter={() => {
            setHeld(true);
          }}
          onMouseLeave={() => {
            setHeld(false);
          }}
          onFocus={() => {
            setHeld(true);
          }}
          onBlur={() => {
            setHeld(false);
          }}
        >
          <span className="undo-notice-text">
            <span className="label">Trash</span>
            <span className="reply-notice-title">{error ?? offer.message}</span>
          </span>
          <button type="button" className="button undo-notice-button" aria-keyshortcuts="Control+Z" onClick={() => void undo(offer)}>
            Undo
          </button>
          <button type="button" className="reply-notice-close" aria-label="Dismiss" onClick={dismiss}>
            ×
          </button>
        </div>
      )}
    </Context.Provider>
  );
}

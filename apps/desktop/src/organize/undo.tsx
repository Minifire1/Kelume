import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { api, toUiError, type ItemKind } from "../api/client";

/** Sent on `window` after chats or notes came back out of the trash or were otherwise changed. */
export const ITEMS_RESTORED = "kelume:items-restored";

/** How long the undo notice stays, unless the pointer or focus is on it. */
export const UNDO_MS = 10_000;

/** An undo other than taking items back out of the trash (v1.3.5: rename, merge). */
export interface CustomUndo {
  /** The word above the message, "Trash" by default. */
  label: string;
  run: () => Promise<void>;
}

interface Offer {
  kind: ItemKind;
  ids: string[];
  message: string;
  custom?: CustomUndo | undefined;
  seq: number;
}

/** `message` replaces the usual "3 notes moved to the trash". */
type OfferUndo = (kind: ItemKind, ids: string[], message?: string, custom?: CustomUndo) => void;

/** Sent on `window` after items changed (restored, renamed, merged), so lists reload. */
export function announceChanged(kind: ItemKind, ids: string[]) {
  window.dispatchEvent(new CustomEvent(ITEMS_RESTORED, { detail: { kind, ids } }));
}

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

  const offerUndo = useCallback<OfferUndo>((kind, ids, message, custom) => {
    if (ids.length === 0) return;
    seq.current += 1;
    setError(null);
    setOffer({ kind, ids, message: message ?? trashedMessage(kind, ids.length), custom, seq: seq.current });
  }, []);

  const dismiss = useCallback(() => {
    setOffer(null);
    setError(null);
  }, []);

  const undo = useCallback(async (which: Offer) => {
    try {
      if (which.custom) await which.custom.run();
      else await api.restoreItems(which.kind, which.ids);
      announceChanged(which.kind, which.ids);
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
            <span className="label">{offer.custom?.label ?? "Trash"}</span>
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

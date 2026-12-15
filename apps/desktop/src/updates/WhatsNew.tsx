import { useEffect, useId, useRef, useState } from "react";

import { api, toUiError } from "../api/client";
import { MessageBody } from "../chat/MessageBody";
import { notesSince } from "./releases";

interface Props {
  current: string;
  /** The version whose notes were last closed; `null` shows only the current one. */
  since: string | null;
  onClose: () => void;
}

/**
 * "What's new": opens once after an update, and from Settings › Updates.
 * The notes ship with the app, so this needs no network.
 */
export function WhatsNew({ current, since, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const releases = notesSince(current, since);
  const [linkError, setLinkError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector<HTMLButtonElement>("[data-close]")?.focus();
    return () => {
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="approval whats-new"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <p className="label approval-kicker">
        <span className="approval-tier">Updated</span>
        <span aria-hidden="true"> · </span>
        <span>Kelume {current}</span>
      </p>
      <h2 id={titleId} className="approval-title">
        What's new
      </h2>
      <div className="whats-new-body">
        {releases.length === 0 ? (
          <p>The notes for this version are on its release page.</p>
        ) : (
          releases.map((r) => (
            <section key={r.version} className="whats-new-release" aria-label={`Version ${r.version}`}>
              <h3 className="whats-new-version mono">{r.version}</h3>
              <p className="whats-new-summary">{r.summary}</p>
              <MessageBody text={r.notes} />
            </section>
          ))
        )}
      </div>
      {linkError && (
        <p className="notice-error" role="alert">
          {linkError}
        </p>
      )}
      <div className="approval-actions">
        <button
          type="button"
          className="button button-quiet"
          onClick={() => {
            setLinkError(null);
            api.openReleasePage(releases.length === 0 ? current : null).catch((e: unknown) => {
              setLinkError(toUiError(e).message);
            });
          }}
        >
          {releases.length === 0 ? "Open release page" : "All release notes"}
        </button>
        <button type="button" className="button button-primary" data-close onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}

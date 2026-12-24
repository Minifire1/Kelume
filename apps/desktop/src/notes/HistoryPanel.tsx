import { useEffect, useEffectEvent, useRef, useState } from "react";

import { api, toUiError, type NoteVersion, type NoteVersionText } from "../api/client";
import { MessageBody } from "../chat/MessageBody";
import { NoteDiff } from "./NoteDiff";
import { savedAt } from "./time";

/** What the preview shows of a picked version (v1.4.1). */
type View = "changes" | "now" | "text";

interface Props {
  noteId: string;
  /** The note's current revision; the list reloads when it changes. */
  revision: number;
  onRestore: (versionId: string) => void;
  onClose: () => void;
}

/**
 * The note's kept versions, newest first. Edits made within a few minutes
 * of each other are one version. Picking one shows what changed in it, how it
 * differs from the note now, or its whole text; restoring makes it the
 * current text and keeps the replaced text as a version too.
 */
export function HistoryPanel({ noteId, revision, onRestore, onClose }: Props) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [selected, setSelected] = useState<NoteVersionText | null>(null);
  // The version before the picked one (null for the first) and the newest.
  const [previous, setPrevious] = useState<NoteVersionText | null>(null);
  const [newest, setNewest] = useState<NoteVersionText | null>(null);
  const [view, setView] = useState<View>("changes");
  const picked = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .noteHistory(noteId)
      .then((list) => {
        if (!cancelled) setVersions(list);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toUiError(e).message);
      });
    return () => {
      cancelled = true;
    };
  }, [noteId, revision]);

  async function pick(id: string) {
    if (!versions) return;
    picked.current = id;
    const before = versions[versions.findIndex((v) => v.id === id) + 1];
    try {
      const [version, older, now] = await Promise.all([
        api.noteVersion(id),
        before ? api.noteVersion(before.id) : null,
        versions[0] ? api.noteVersion(versions[0].id) : null,
      ]);
      if (picked.current !== id) return; // another one was picked meanwhile
      setSelected(version);
      setPrevious(older);
      setNewest(now);
      setError(null);
    } catch (e) {
      setError(toUiError(e).message);
    }
  }

  // An open preview follows saves: the newest version is another text now.
  const refresh = useEffectEvent(() => {
    if (picked.current !== null && versions?.some((v) => v.id === picked.current)) void pick(picked.current);
  });
  useEffect(() => {
    refresh();
  }, [versions]);

  const current = versions?.[0]?.id;
  const views: { id: View; label: string }[] = [
    ...(previous ? [{ id: "changes" as const, label: "What changed" }] : []),
    ...(selected && selected.id !== current ? [{ id: "now" as const, label: "Compared with now" }] : []),
    { id: "text", label: "Full text" },
  ];
  const shown = views.some((v) => v.id === view) ? view : views[0]?.id;
  return (
    <aside className="history" aria-label="Note history" data-reading={selected ? "" : undefined}>
      <div className="history-head">
        <h2 className="label">History</h2>
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </div>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      {versions === null ? (
        <p className="hint history-empty">Loading…</p>
      ) : (
        <ol className="history-list">
          {versions.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                className="history-item"
                aria-current={selected?.id === v.id ? "true" : undefined}
                onClick={() => void pick(v.id)}
              >
                <span className="history-when mono">
                  {savedAt(v.savedAt)}
                  {v.id === current ? " · current" : ""}
                </span>
                <span className="history-title">{v.title}</span>
                <span className="history-size mono">
                  rev {v.revision} · {v.chars} chars
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {selected && (
        <div className="history-preview">
          <div className="history-preview-head">
            <span className="label">Saved {savedAt(selected.savedAt)}</span>
            <button
              type="button"
              className="button"
              disabled={selected.id === current}
              title={selected.id === current ? "This is the current text" : undefined}
              onClick={() => {
                onRestore(selected.id);
              }}
            >
              Restore this version
            </button>
          </div>
          {views.length > 1 && (
            <fieldset className="segmented history-view">
              <legend>Show</legend>
              {views.map((v) => (
                <label key={v.id} className="segment">
                  <input
                    type="radio"
                    name="history-view"
                    checked={shown === v.id}
                    onChange={() => {
                      setView(v.id);
                    }}
                  />
                  <span>{v.label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <h3 className="history-preview-title">{selected.title}</h3>
          {shown === "changes" && previous ? (
            <NoteDiff before={previous} after={selected} />
          ) : shown === "now" && newest ? (
            <>
              <p className="hint history-now-hint">Struck out: only in this version. Marked: only in the note now.</p>
              <NoteDiff before={selected} after={newest} />
            </>
          ) : selected.body.trim() ? (
            <MessageBody text={selected.body} images />
          ) : (
            <p className="hint">Empty</p>
          )}
        </div>
      )}
    </aside>
  );
}

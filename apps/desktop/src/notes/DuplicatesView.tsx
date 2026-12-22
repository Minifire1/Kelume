import { useEffect, useState } from "react";

import { api, toUiError, type DuplicateGroup, type MergeAddition, type MergedNotes } from "../api/client";
import { announceChanged, useOfferUndo } from "../organize/undo";
import { savedAt } from "./time";

interface Props {
  onOpenNote: (noteId: string) => void;
  /** After a merge, so the lists reload. */
  onMerged: () => void;
  onClose: () => void;
}

/**
 * Notes with near-identical text, group by group (v1.3.5). The newest is
 * kept unless another is picked; merging adds what only the others say to
 * it, then moves them to the trash. Found on this PC, without a model.
 */
export function DuplicatesView({ onOpenNote, onMerged, onClose }: Props) {
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped to look again. */
  const [run, setRun] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.duplicateNotes().then(
      (found) => {
        if (cancelled) return;
        setGroups(found);
        setError(null);
      },
      (e: unknown) => {
        if (!cancelled) setError(toUiError(e).message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [run]);

  return (
    <section className="trash duplicates" aria-labelledby="duplicates-heading">
      <div className="trash-head">
        <div>
          <span className="label">Notes</span>
          <h2 id="duplicates-heading" className="chat-title">
            Duplicates
          </h2>
        </div>
        <div className="trash-head-actions">
          <button
            type="button"
            className="button button-quiet"
            onClick={() => {
              setGroups(null);
              setRun((r) => r + 1);
            }}
          >
            Look again
          </button>
          <button type="button" className="button button-quiet" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <p className="trash-rule hint">
        Notes whose text is nearly the same. Titles do not count, and nothing is changed until you press Merge.
      </p>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      {groups === null && !error && <p className="hint">Comparing your notes…</p>}
      {groups?.length === 0 && (
        <div className="empty-state trash-empty">
          <p>No two notes are alike enough to merge.</p>
        </div>
      )}
      {groups?.map((group, i) => (
        <Group
          key={group.notes.map((n) => n.note.id).join()}
          number={i + 1}
          group={group}
          onOpenNote={onOpenNote}
          onMerged={(keptId) => {
            setGroups((all) => all?.filter((g) => !g.notes.some((n) => n.note.id === keptId)) ?? null);
            onMerged();
          }}
          onUndone={() => {
            setRun((r) => r + 1);
          }}
        />
      ))}
    </section>
  );
}

function Group({
  number,
  group,
  onOpenNote,
  onMerged,
  onUndone,
}: {
  number: number;
  group: DuplicateGroup;
  onOpenNote: (noteId: string) => void;
  onMerged: (keptId: string) => void;
  onUndone: () => void;
}) {
  const offerUndo = useOfferUndo();
  const newest = group.notes[0]?.note.id ?? "";
  const [keep, setKeep] = useState(newest);
  /** Notes left out of the merge, kept as they are. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [preview, setPreview] = useState<MergeAddition[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = group.notes.map((n) => n.note.id).filter((id) => id !== keep && !left.has(id));
  const keptTitle = group.notes.find((n) => n.note.id === keep)?.note.title ?? "";

  async function attempt(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(toUiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  async function merge() {
    const done = await api.mergeNotes(keep, others);
    announceChanged("note", [keep, ...done.trashed]);
    offerUndo("note", [keep, ...done.trashed], `Merged into “${done.note.title}”`, {
      label: "Merge",
      run: async () => {
        await undoMerge(done);
        onUndone();
      },
    });
    onMerged(keep);
  }

  return (
    <section className="duplicate-group" aria-label={`Group ${String(number)}`}>
      <ul className="trash-list">
        {group.notes.map((d) => {
          const id = d.note.id;
          const kept = id === keep;
          return (
            <li key={id} className="duplicate-item">
              <label className="duplicate-keep">
                <input
                  type="radio"
                  name={`keep-${String(number)}`}
                  aria-label={`Keep ${d.note.title}`}
                  checked={kept}
                  onChange={() => {
                    setKeep(id);
                    setPreview(null);
                  }}
                />
                <span className="mono">{kept ? "Keep" : ""}</span>
              </label>
              <span className="duplicate-text">
                <button
                  type="button"
                  className="link-button duplicate-title"
                  aria-label={`Open ${d.note.title}`}
                  onClick={() => {
                    onOpenNote(id);
                  }}
                >
                  {d.note.title}
                </button>
                <span className="duplicate-snippet hint">{d.snippet}</span>
                <span className="trash-when mono">
                  {savedAt(d.note.updatedAt)} · {d.words} {d.words === 1 ? "word" : "words"}
                  {id === newest ? "" : d.alike === 100 ? " · same text" : ` · ${String(d.alike)}% alike`}
                </span>
              </span>
              {!kept && (
                <label className="duplicate-include">
                  <input
                    type="checkbox"
                    aria-label={`Merge ${d.note.title}`}
                    checked={!left.has(id)}
                    onChange={() => {
                      setLeft((current) => {
                        const next = new Set(current);
                        if (!next.delete(id)) next.add(id);
                        return next;
                      });
                      setPreview(null);
                    }}
                  />
                  <span className="hint">merge</span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      <div className="duplicate-actions">
        <button
          type="button"
          className="button button-quiet"
          disabled={busy || others.length === 0}
          onClick={() =>
            void attempt(async () => {
              setPreview(await api.previewMerge(keep, others));
            })
          }
        >
          What would be added
        </button>
        <button
          type="button"
          className="button"
          disabled={busy || others.length === 0}
          onClick={() => void attempt(merge)}
        >
          Merge {others.length + 1} notes
        </button>
      </div>
      {preview && (
        <div className="duplicate-preview" aria-label="What would be added">
          <p className="hint">
            “{keptTitle}” keeps its own text and gets the lines below. The other{" "}
            {preview.length === 1 ? "note goes" : "notes go"} to the trash.
          </p>
          {preview.map((a) =>
            a.text === null ? (
              <p key={a.noteId} className="hint">
                Nothing new in “{a.title}”.
              </p>
            ) : (
              <figure key={a.noteId}>
                <figcaption className="label">From {a.title}</figcaption>
                <pre className="mono">{a.text}</pre>
              </figure>
            ),
          )}
        </div>
      )}
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Puts a merge back: the notes out of the trash, the kept note's text and tags as before. */
async function undoMerge(done: MergedNotes) {
  if (done.addedTags.length > 0) await api.tagItems("note", [done.note.id], [], done.addedTags);
  await api.restoreItems("note", done.trashed);
  if (done.previousVersionId !== null) {
    // The note may have been edited since: its revision now is what counts.
    const now = await api.note(done.note.id);
    await api.restoreNoteVersion(done.note.id, done.previousVersionId, now.revision);
  }
}

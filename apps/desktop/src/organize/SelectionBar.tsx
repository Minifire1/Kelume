import { useState } from "react";

import { api, toUiError, type ItemKind } from "../api/client";
import { useApproval } from "../permissions/ApprovalProvider";
import { FolderPicker } from "./FolderPicker";
import { GroupPicker } from "./GroupPicker";
import { RenamePanel } from "./RenamePanel";
import { useLabels } from "./labels";
import type { Selection } from "./selection";
import { useOfferUndo } from "./undo";

interface Props {
  kind: ItemKind;
  selection: Selection;
  /** The titles of the listed items, for renaming (v1.3.5). */
  titles: ReadonlyMap<string, string>;
  /** How many items the list shows, for "Select all". */
  shown: number;
  /** After items moved to the trash, so the list reloads. */
  onTrashed: (ids: string[]) => void;
  /** The list shows the archive (v1.3.4): Archive becomes "Take out". */
  inArchive?: boolean;
}

const nouns = (kind: ItemKind, n: number) =>
  kind === "chat" ? (n === 1 ? "conversation" : "conversations") : n === 1 ? "note" : "notes";

/**
 * What can be done to the picked chats or notes together (v1.3.2): tag,
 * export, move to the trash. Sits at the top of the list while picking.
 * Moving to the trash never asks (Undo, and 30 days in the trash); export
 * asks once for the whole selection.
 */
export function SelectionBar({ kind, selection, shown, titles, onTrashed, inArchive = false }: Props) {
  const labels = useLabels();
  const withApproval = useApproval();
  const offerUndo = useOfferUndo();
  const [tagging, setTagging] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const [filing, setFiling] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const ids = selection.ids;
  const n = ids.length;
  const none = n === 0;
  // Tags on any picked item, each once, as first spelled.
  const present = [
    ...new Map(ids.flatMap((id) => labels.get(kind, id)?.tags ?? []).map((t) => [t.toLowerCase(), t])).values(),
  ].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

  async function run(task: () => Promise<void>) {
    setMessage(null);
    try {
      await task();
    } catch (e) {
      setMessage({ tone: "error", text: toUiError(e).message });
    }
  }

  /** Adds the tag; with `replace`, it becomes the only tag on the items. */
  async function addTag(replace = false) {
    const name = draft.trim();
    if (!name) return;
    const same = (t: string) => t.toLowerCase() === name.replace(/^#+/, "").toLowerCase();
    if (await labels.tagMany(kind, ids, [name], replace ? present.filter((t) => !same(t)) : [])) {
      setDraft("");
      setMessage({ tone: "ok", text: `${replace ? "Retagged" : "Tagged"} ${String(n)} ${nouns(kind, n)}.` });
    }
  }

  return (
    <div className="selection" role="region" aria-label={`Selected ${kind === "chat" ? "conversations" : "notes"}`}>
      <div className="selection-bar" role="toolbar" aria-label="Work on the selection">
        <span className="selection-count mono" aria-live="polite">
          {n} selected
        </span>
        {n < shown ? (
          <button type="button" className="link-button" onClick={selection.all}>
            All
          </button>
        ) : (
          <button type="button" className="link-button" onClick={selection.none}>
            None
          </button>
        )}
        <button type="button" className="link-button selection-done" onClick={selection.stop}>
          Done
        </button>
        <span className="selection-actions">
          <button
            type="button"
            className="link-button"
            aria-expanded={tagging}
            disabled={none}
            onClick={() => {
              setTagging((t) => !t);
            }}
          >
            Tag
          </button>
          <button
            type="button"
            className="link-button"
            aria-expanded={renaming}
            disabled={none}
            onClick={() => {
              setRenaming((r) => !r);
            }}
          >
            Rename
          </button>
          {kind === "chat" && (
            <button
              type="button"
              className="link-button"
              aria-expanded={filing}
              disabled={none}
              onClick={() => {
                setFiling((f) => !f);
              }}
            >
              Folder
            </button>
          )}
          {kind === "chat" && (
            <button
              type="button"
              className="link-button"
              aria-expanded={grouping}
              disabled={none}
              onClick={() => {
                setGrouping((g) => !g);
              }}
            >
              Group
            </button>
          )}
          <button
            type="button"
            className="link-button"
            disabled={none}
            onClick={() =>
              void run(async () => {
                const done = await withApproval(() => api.exportItems(kind, ids));
                if (done) {
                  setMessage({ tone: "ok", text: `${String(done.items)} ${nouns(kind, done.items)} saved to ${done.path}` });
                }
              })
            }
          >
            Export
          </button>
          <button
            type="button"
            className="link-button"
            disabled={none}
            onClick={() =>
              void run(async () => {
                const picked = [...ids];
                if (await labels.setArchived(kind, picked, !inArchive)) {
                  selection.stop();
                }
              })
            }
          >
            {inArchive ? "Take out" : "Archive"}
          </button>
          <button
            type="button"
            className="link-button link-danger"
            disabled={none}
            onClick={() =>
              void run(async () => {
                const picked = [...ids];
                await api.trashItems(kind, picked);
                selection.stop();
                onTrashed(picked);
                offerUndo(kind, picked);
              })
            }
          >
            Move to trash
          </button>
        </span>
      </div>
      {renaming && !none && (
        <RenamePanel
          kind={kind}
          items={ids.map((id) => ({ id, title: titles.get(id) ?? "" }))}
          onDone={() => {
            setRenaming(false);
          }}
        />
      )}
      {filing && !none && kind === "chat" && (
        <div className="selection-tags">
          <FolderPicker
            ids={ids}
            current={sameGroup(ids.map((id) => labels.get("chat", id)?.folder ?? ""))}
            label={`Note folder for ${String(n)} ${nouns(kind, n)}`}
            onMoved={(name) => {
              setFiling(false);
              setMessage({
                tone: "ok",
                text: name === null ? `Took ${String(n)} ${nouns(kind, n)} out of the folder.` : `Put ${String(n)} ${nouns(kind, n)} in ${name}.`,
              });
            }}
          />
        </div>
      )}
      {grouping && !none && kind === "chat" && (
        <div className="selection-tags">
          <GroupPicker
            ids={ids}
            current={sameGroup(ids.map((id) => labels.get("chat", id)?.group ?? ""))}
            label={`Group for ${String(n)} ${nouns(kind, n)}`}
            onMoved={(name) => {
              setGrouping(false);
              setMessage({
                tone: "ok",
                text: name === null ? `Took ${String(n)} ${nouns(kind, n)} out of their group.` : `Moved ${String(n)} ${nouns(kind, n)} to ${name}.`,
              });
            }}
          />
        </div>
      )}
      {tagging && !none && (
        <div className="selection-tags">
          <form
            className="name-form"
            onSubmit={(e) => {
              e.preventDefault();
              void addTag();
            }}
          >
            <input
              className="field"
              aria-label={`Tag to add to ${String(n)} ${nouns(kind, n)}`}
              placeholder="Add a tag"
              list={`selection-tags-${kind}`}
              value={draft}
              maxLength={40}
              onChange={(e) => {
                setDraft(e.target.value);
              }}
            />
            <datalist id={`selection-tags-${kind}`}>
              {labels.tags.map((t) => (
                <option key={t.id} value={t.name} />
              ))}
            </datalist>
            <button type="submit" className="button" disabled={!draft.trim()}>
              Add
            </button>
            {present.length > 0 && (
              <button
                type="button"
                className="button button-quiet"
                disabled={!draft.trim()}
                title="Make this the only tag on the selection"
                onClick={() => void addTag(true)}
              >
                Replace all
              </button>
            )}
          </form>
          {present.length > 0 && (
            <ul className="selection-tag-list" aria-label="Tags on the selection">
              {present.map((tag) => (
                <li key={tag}>
                  <span className="mono">#{tag}</span>
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Take #${tag} off the selection`}
                    onClick={() => void labels.tagMany(kind, ids, [], [tag])}
                  >
                    remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {(message ?? labels.error) && (
        <p
          className={message?.tone === "ok" ? "selection-note hint" : "selection-note notice-error"}
          role={message?.tone === "ok" ? "status" : "alert"}
        >
          {message?.text ?? labels.error?.message}
        </p>
      )}
    </div>
  );
}

/** The group or folder every picked chat is in ("" for none), or null when they differ. */
function sameGroup(groups: string[]): string | null {
  const first = groups[0] ?? "";
  return groups.every((g) => g === first) ? first : null;
}

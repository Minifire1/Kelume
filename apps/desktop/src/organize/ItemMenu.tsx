import { useEffect, useId, useRef, useState } from "react";

import { api, toUiError, type ItemKind } from "../api/client";
import { FolderPicker } from "./FolderPicker";
import { GroupPicker } from "./GroupPicker";
import { COLORS, colorName, useLabels } from "./labels";
import { tagLabel } from "./marks";

interface Props {
  kind: ItemKind;
  id: string;
  title: string;
  /** The id of the element holding the item's title, so the button can say which item it is for. */
  titleId: string;
}

/**
 * The ⋯ button at the end of a chat or note row (v1.3.0): pin, color mark
 * and tags in one small panel. Renaming stays where it was: the conversation
 * header for chats, the title field for notes.
 */
export function ItemMenu({ kind, id, title, titleId }: Props) {
  const labels = useLabels();
  const own = labels.get(kind, id);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  /** Tag ideas from the local model (v1.3.4): null until asked. */
  const [ideas, setIdeas] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const suggestions = useId();
  const noun = kind === "chat" ? "chat" : "note";

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
    };
  }, [open]);

  const tags = own?.tags ?? [];

  async function suggest() {
    setAsking(true);
    setIdeaError(null);
    try {
      setIdeas(await api.suggestTags(kind, id));
    } catch (e) {
      setIdeaError(toUiError(e).message);
    } finally {
      setAsking(false);
    }
  }

  async function addTag() {
    const names = draft
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (names.length === 0) return;
    if (await labels.setTags(kind, id, [...tags, ...names])) setDraft("");
  }

  return (
    <span
      className="item-menu"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="item-menu-button"
        aria-label={`Organize this ${noun}`}
        aria-describedby={titleId}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div className="item-menu-panel" role="dialog" aria-label={`Organize ${noun} ${title}`}>
          <button
            type="button"
            className="item-menu-row"
            autoFocus
            onClick={() => void labels.pin(kind, id, !own?.pinnedAt)}
          >
            {own?.pinnedAt ? "Unpin" : "Pin to top"}
          </button>
          <button
            type="button"
            className="item-menu-row"
            onClick={() => {
              void labels.setArchived(kind, [id], !own?.archivedAt).then((ok) => {
                if (ok) setOpen(false);
              });
            }}
          >
            {own?.archivedAt ? "Take out of the archive" : "Archive"}
          </button>
          <div className="item-menu-group" role="group" aria-label="Color mark">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className="swatch"
                data-color={c}
                aria-label={colorName(c)}
                aria-pressed={own?.color === c}
                onClick={() => void labels.setColor(kind, id, own?.color === c ? null : c)}
              />
            ))}
            <button
              type="button"
              className="link-button"
              disabled={!own?.color}
              onClick={() => void labels.setColor(kind, id, null)}
            >
              no mark
            </button>
          </div>
          {kind === "chat" && (
            <>
              <GroupPicker ids={[id]} current={own?.group ?? ""} label="Chat group" />
              <FolderPicker ids={[id]} current={own?.folder ?? ""} label="Note folder" />
            </>
          )}
          <div className="item-menu-tags">
            {tags.length > 0 && (
              <ul className="tag-chips" aria-label="Tags">
                {tags.map((t) => (
                  <li key={t}>
                    <span>{tagLabel(t, labels.tagColor(t))}</span>
                    <button
                      type="button"
                      aria-label={`Remove tag ${t}`}
                      onClick={() =>
                        void labels.setTags(
                          kind,
                          id,
                          tags.filter((x) => x !== t),
                        )
                      }
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <input
              className="field"
              aria-label="Add a tag"
              placeholder="Add a tag, then Enter"
              list={suggestions}
              value={draft}
              maxLength={64}
              onChange={(e) => {
                setDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  void addTag();
                }
              }}
            />
            <div className="tag-ideas">
              {ideas === null || ideas.length === 0 ? (
                <button type="button" className="link-button" disabled={asking} onClick={() => void suggest()}>
                  {asking ? "Asking the local model…" : "Suggest tags"}
                </button>
              ) : (
                <>
                  <span className="hint">Ideas:</span>
                  {ideas.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="link-button"
                      aria-label={`Add suggested tag ${t}`}
                      onClick={() => {
                        void labels.setTags(kind, id, [...tags, t]).then((ok) => {
                          if (ok) setIdeas((list) => list?.filter((x) => x !== t) ?? null);
                        });
                      }}
                    >
                      +{tagLabel(t, labels.tagColor(t))}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                      setIdeas(null);
                    }}
                  >
                    ignore
                  </button>
                </>
              )}
              {ideas?.length === 0 && !asking && <span className="hint">No new ideas.</span>}
              {ideaError && (
                <span className="notice-error" role="alert">
                  {ideaError}
                </span>
              )}
            </div>
            <datalist id={suggestions}>
              {labels.tags
                .filter((t) => !tags.some((x) => x.toLowerCase() === t.name.toLowerCase()))
                .map((t) => (
                  <option key={t.id} value={t.name} />
                ))}
            </datalist>
          </div>
          {labels.error && (
            <p className="notice-error" role="alert">
              {labels.error.message}
            </p>
          )}
        </div>
      )}
    </span>
  );
}

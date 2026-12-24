import type { NoteLinks } from "../api/client";

interface Props {
  /** Null while loading. */
  links: NoteLinks | null;
  onOpen: (noteId: string) => void;
  /** Makes the note a link points to that does not exist yet. */
  onCreate: (title: string) => void;
  onClose: () => void;
}

/** What links to this note (with the line around each link) and what it links to. */
export function LinksPanel({ links, onOpen, onCreate, onClose }: Props) {
  return (
    <aside className="history links" aria-label="Note links">
      <div className="history-head">
        <h2 className="label">Links</h2>
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </div>
      {links === null ? (
        <p className="hint history-empty">Loading…</p>
      ) : (
        <div className="links-scroll">
          <h3 className="label links-heading">Linked from · {links.linkedFrom.length}</h3>
          {links.linkedFrom.length === 0 && (
            <p className="hint history-empty">No note links here yet. Type [[ in another note and pick this one.</p>
          )}
          <ul className="links-list">
            {links.linkedFrom.map((from) => (
              <li key={from.note.id}>
                <button
                  type="button"
                  className="history-item"
                  onClick={() => {
                    onOpen(from.note.id);
                  }}
                >
                  <span className="history-title">{from.note.title}</span>
                  {from.mentions.map((m) => (
                    <span key={m} className="links-mention">
                      {m}
                    </span>
                  ))}
                  {from.links > 1 && <span className="history-size mono">{from.links} links</span>}
                </button>
              </li>
            ))}
          </ul>
          <h3 className="label links-heading">Links to · {links.linksTo.length}</h3>
          {links.linksTo.length === 0 && (
            <p className="hint history-empty">This note has no links. Type [[ to add one.</p>
          )}
          <ul className="links-list">
            {links.linksTo.map((to) => (
              <li key={to.note?.id ?? `new:${to.title}`}>
                <button
                  type="button"
                  className="history-item"
                  onClick={() => {
                    if (to.note) onOpen(to.note.id);
                    else onCreate(to.title);
                  }}
                >
                  <span className="history-title">{to.note?.title ?? to.title}</span>
                  {!to.note && <span className="history-size">Not written yet · create it</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}

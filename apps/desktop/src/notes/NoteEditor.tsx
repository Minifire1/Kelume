import { Selection } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, toUiError, type Folder, type Note, type NoteLinks, type NoteSummary } from "../api/client";
import { useLabels } from "../organize/labels";
import { TagText } from "../organize/marks";
import { splitQuickTags } from "../organize/quickTag";
import { announceChanged, ITEMS_RESTORED } from "../organize/undo";
import { useApproval } from "../permissions/ApprovalProvider";
import { usePrint } from "../shell/print";
import { noteExtensions, noteMarkdown } from "./extensions";
import { HistoryPanel } from "./HistoryPanel";
import { altFor, IMAGE_TYPES, imageFiles, keepImage, pastedImages } from "./images";
import { LinksPanel } from "./LinksPanel";
import { LinkSuggest, type LinkSuggestHandle } from "./LinkSuggest";
import { SourceEditor } from "./SourceEditor";
import { savedAt } from "./time";
import { renameLinks, resolveTarget, titleIndex, wordSummary } from "./wikilinks";

/** How long typing must pause before the note is saved. */
export const SAVE_DELAY_MS = 1000;

type SaveState =
  | { kind: "saved" }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "failed"; message: string }
  /** Someone else saved first; autosave stops until the user decides. */
  | { kind: "conflict"; revision: number };

interface Props {
  initial: Note;
  folders: Folder[];
  /** Every note not in the trash, for links between them (v1.4.0). */
  notes: NoteSummary[];
  /** Opens another note, for example from a link. */
  onOpenNote: (noteId: string) => void;
  /** Whether the Links panel is open; kept while moving from note to note. */
  linksOpen: boolean;
  onLinksOpen: (open: boolean) => void;
  /** The note was saved, moved or restored: the list should show it. */
  onChanged: (note: Note) => void;
  /** The note was moved to the trash. */
  onTrashed: (note: Note) => void;
  /** A new note was made (a copy after a conflict): open it. */
  onCreated: (note: Note) => void;
  /** Attaches the note to a new chat message, once its edits are saved. */
  onAttachToChat: (note: { id: string; title: string }) => void;
  /** Opens Chat with this note beside it (v1.4.2); not given when it already is. */
  onBeside?: ((noteId: string) => void) | undefined;
}

/**
 * One note: its title, a Markdown editor and the actions on it. Edits are
 * saved on their own after a short pause, and when the note is closed. A
 * save names the revision it started from, so if the note was saved from
 * somewhere else in between, nothing is overwritten: the user chooses.
 */
export function NoteEditor({
  initial,
  folders,
  notes,
  onOpenNote,
  linksOpen,
  onLinksOpen,
  onChanged,
  onTrashed,
  onCreated,
  onAttachToChat,
  onBeside,
}: Props) {
  const withApproval = useApproval();
  const printItem = usePrint();
  const [title, setTitle] = useState(initial.title);
  const [note, setNote] = useState(initial);
  const [state, setState] = useState<SaveState>({ kind: "saved" });
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Rich text (Tiptap) or the Markdown itself (CodeMirror).
  const [source, setSource] = useState(false);
  // Bumped when the text is replaced from outside, so the source view reloads.
  const [loads, setLoads] = useState(0);

  // What the core holds, and what is on screen. Refs, so timers and the
  // final save on close always see the latest values.
  const saved = useRef({ revision: initial.revision, title: initial.title, body: initial.body });
  const draft = useRef({ title: initial.title, body: initial.body });
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef<Promise<void> | null>(null);
  const blocked = useRef(false);
  const labels = useLabels();
  // Quick tag (v1.3.3): #tags at the end of the title become the note's tags.
  const quickTags = splitQuickTags(title).tags;
  // The title that links to this note use now; a new one is passed on once
  // the user is done with it (v1.4.0).
  const linkedTitle = useRef(initial.title);
  const storedTitle = useRef(initial.title);
  const triedTitle = useRef<string | null>(null);
  // While the title is being typed, links wait.
  const titling = useRef(false);
  const index = titleIndex(notes);
  const indexRef = useRef(index);
  indexRef.current = index;
  const openTargetRef = useRef<(target: string) => void>(() => undefined);
  const suggest = useRef<LinkSuggestHandle>(null);
  const insertImagesRef = useRef<(files: File[]) => Promise<void>>(() => Promise.resolve());
  const imagePicker = useRef<HTMLInputElement>(null);
  const [links, setLinks] = useState<NoteLinks | null>(null);
  const [linksStale, setLinksStale] = useState(0);
  // The Markdown on screen, for the word count.
  const [text, setText] = useState(initial.body);

  const editor = useEditor({
    extensions: noteExtensions("Write here. Markdown shortcuts work: # heading, - list, > quote, ``` code. [[ links a note.", {
      exists: (target) => resolveTarget(indexRef.current, target) !== undefined,
      open: (target) => {
        openTargetRef.current(target);
      },
    }),
    content: initial.body,
    contentType: "markdown",
    editorProps: {
      attributes: { class: "note-body md", "aria-label": "Note text", spellcheck: "true" },
      handlePaste: (_, event) => {
        const files = pastedImages(event);
        if (files.length > 0) void insertImagesRef.current(files);
        return files.length > 0;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = moved ? [] : imageFiles(event.dataTransfer?.files);
        if (files.length === 0) return false;
        event.preventDefault();
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        if (at !== undefined) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at))));
        void insertImagesRef.current(files);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      draft.current.body = noteMarkdown(e);
      setText(draft.current.body);
      schedule();
    },
  });

  // The note was moved from the list (drag or "move") while it is open.
  const [seenFolder, setSeenFolder] = useState(initial.folderId);
  if (seenFolder !== initial.folderId) {
    setSeenFolder(initial.folderId);
    setNote((n) => ({ ...n, folderId: initial.folderId }));
  }

  const isDirty = () => draft.current.title !== saved.current.title || draft.current.body !== saved.current.body;

  const save = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current);
    if (blocked.current) return;
    if (inFlight.current) {
      await inFlight.current;
      return save();
    }
    if (!isDirty()) {
      setState({ kind: "saved" });
      return;
    }
    const { title: t, body } = draft.current;
    setState({ kind: "saving" });
    const run = (async () => {
      try {
        const next = await api.saveNote(initial.id, saved.current.revision, t, body);
        // The core trims the title and fills in "Untitled"; the text is kept as written.
        saved.current = { revision: next.revision, title: t, body: next.body };
        storedTitle.current = next.title;
        if (!titling.current) void relinkRef.current();
        setNote(next);
        onChanged(next);
        setState(isDirty() ? { kind: "pending" } : { kind: "saved" });
      } catch (e) {
        const error = toUiError(e);
        if (error.code === "conflict") {
          blocked.current = true;
          const current = await api.note(initial.id).catch(() => null);
          setState({ kind: "conflict", revision: current?.revision ?? saved.current.revision + 1 });
        } else {
          setState({ kind: "failed", message: error.message });
        }
      }
    })();
    inFlight.current = run;
    await run;
    inFlight.current = null;
    // Typing during the save left more to save. (`blocked` may have been
    // set while awaiting; TypeScript cannot see that.)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (isDirty() && !blocked.current) schedule();
  }, [initial.id, onChanged]);

  const saveRef = useRef(save);
  saveRef.current = save;

  function schedule() {
    if (blocked.current) return;
    setState((s) => (s.kind === "saving" ? s : { kind: "pending" }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveRef.current(), SAVE_DELAY_MS);
  }

  // Closing the note (switching notes or sections) saves what is left.
  useEffect(() => {
    function onHide() {
      if (document.visibilityState === "hidden") void saveRef.current();
    }
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      // Whatever is left is saved, then links follow a new title.
      const last = isDirty() && !blocked.current ? saveRef.current() : Promise.resolve(inFlight.current);
      void last.then(() => relinkRef.current()).catch(() => undefined);
    };
  }, []);

  // Titles may have changed: draw the links again. Not a transaction, which
  // could make the editor tidy up a note that was only opened.
  useEffect(() => {
    if (!editor.isDestroyed) editor.view.updateState(editor.state);
  }, [editor, notes]);

  useEffect(() => {
    function onChanged() {
      setLinksStale((n) => n + 1);
    }
    window.addEventListener(ITEMS_RESTORED, onChanged);
    return () => {
      window.removeEventListener(ITEMS_RESTORED, onChanged);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.noteLinks(initial.id).then(
      (found) => {
        if (!cancelled) setLinks(found);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [initial.id, note.revision, linksStale]);

  /** Passes a new title on to the links that use the old one. */
  async function relink() {
    const before = linkedTitle.current;
    const after = storedTitle.current;
    if (before === after || triedTitle.current === after || blocked.current) return;
    triedTitle.current = after;
    try {
      const done = await api.relinkNote(initial.id, before);
      // Links left with the old title follow the next one instead.
      if (!done.leftBehind) linkedTitle.current = after;
      if (done.ownLinks) renameOwnLinks(before, after);
      if (done.leftBehind) {
        setNotice({
          tone: "ok",
          text: "Links to this note keep the old title: another note has the new one, or it holds [[, ]] or |.",
        });
      } else if (done.notes > 0) {
        const where = done.notes === 1 ? "1 note" : `${String(done.notes)} notes`;
        setNotice({ tone: "ok", text: `Links in ${where} now use the new title.` });
      }
      if (done.notes > 0) announceChanged("note", []);
    } catch (e) {
      triedTitle.current = null;
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  function renameOwnLinks(before: string, after: string) {
    draft.current.body = renameLinks(draft.current.body, before, after);
    if (!editor.isDestroyed) {
      const cursor = editor.state.selection.from;
      setText(draft.current.body);
      editor
        .chain()
        .setContent(draft.current.body, { contentType: "markdown", emitUpdate: false })
        .setTextSelection(cursor)
        .run();
      setLoads((n) => n + 1);
    }
    void save();
  }
  const relinkRef = useRef(relink);
  relinkRef.current = relink;

  /** Leaving the title. A title not saved yet passes on after it is. */
  function leaveTitle() {
    takeQuickTags();
    titling.current = false;
    if (!isDirty()) void relink();
  }

  /** Enter in the title: save it now, so the links follow at once. */
  async function commitTitle() {
    takeQuickTags();
    titling.current = false;
    await save();
    await relink();
  }

  async function createLinked(title: string) {
    try {
      await save();
      const made = await api.createNote(note.folderId, title);
      onCreated(made);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function openNote(id: string) {
    await save();
    if (id !== initial.id) onOpenNote(id);
  }

  openTargetRef.current = (target) => {
    const found = resolveTarget(indexRef.current, target);
    if (found) void openNote(found.id);
    else void createLinked(target.split("#")[0]?.trim() || target);
  };

  /** Saves pending edits first, so an action works on what is on screen. */
  async function settle(): Promise<boolean> {
    await save();
    return !blocked.current && !isDirty();
  }

  function showLoaded(next: Note) {
    saved.current = { revision: next.revision, title: next.title, body: next.body };
    draft.current = { title: next.title, body: next.body };
    setTitle(next.title);
    setNote(next);
    linkedTitle.current = next.title;
    storedTitle.current = next.title;
    triedTitle.current = null;
    setText(next.body);
    editor.commands.setContent(next.body, { contentType: "markdown", emitUpdate: false });
    if (!source) {
      // The editor may write the same text slightly differently; that is not an edit.
      draft.current.body = noteMarkdown(editor);
      saved.current.body = draft.current.body;
    }
    setLoads((n) => n + 1);
    onChanged(next);
  }

  /** A bulk rename, a merge or its undo changed this note (v1.3.5). */
  async function takeOutsideChange() {
    await inFlight.current;
    // Edits not saved yet are never dropped: saving them reports the conflict.
    if (isDirty() || blocked.current) return;
    const current = await api.note(initial.id);
    if (isDirty() || current.revision === saved.current.revision) return;
    showLoaded(current);
  }
  const outsideRef = useRef(takeOutsideChange);
  outsideRef.current = takeOutsideChange;

  useEffect(() => {
    function onChangedOutside(event: Event) {
      // Any note may have changed: links in it follow other notes' titles.
      const { kind } = (event as CustomEvent<{ kind: string }>).detail;
      // If it cannot be read now, the next save reports the conflict.
      if (kind === "note") outsideRef.current().catch(() => undefined);
    }
    window.addEventListener(ITEMS_RESTORED, onChangedOutside);
    return () => {
      window.removeEventListener(ITEMS_RESTORED, onChangedOutside);
    };
  }, [initial.id]);

  async function discardMine() {
    try {
      const current = await api.note(initial.id);
      blocked.current = false;
      showLoaded(current);
      setState({ kind: "saved" });
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function keepBoth() {
    try {
      const copy = await api.createNote(note.folderId, `${draft.current.title.trim() || "Untitled"} (my copy)`);
      const filled = await api.saveNote(copy.id, copy.revision, copy.title, draft.current.body);
      blocked.current = false;
      await discardMine();
      onCreated(filled);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function trash() {
    if (!(await settle())) return;
    try {
      const trashed = await api.trashNote(initial.id);
      blocked.current = true;
      onTrashed(trashed);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  /** Keeps images with this note (v1.4.1). The ones that fail are named in the notice. */
  async function keepImages(files: File[]): Promise<{ src: string; alt: string }[]> {
    setNotice(null);
    const kept: { src: string; alt: string }[] = [];
    for (const file of files) {
      try {
        kept.push({ src: await keepImage(initial.id, file), alt: altFor(file) });
      } catch (e) {
        setNotice({ tone: "error", text: toUiError(e).message });
      }
    }
    return kept;
  }

  async function insertImages(files: File[]) {
    const kept = await keepImages(files);
    if (kept.length === 0 || editor.isDestroyed) return;
    editor.view.focus();
    editor.commands.insertContent(kept.map((attrs) => ({ type: "image", attrs })));
  }
  insertImagesRef.current = insertImages;

  function toggleSource() {
    if (source) {
      // Back to rich text: show what was typed in the source view.
      editor.commands.setContent(draft.current.body, { contentType: "markdown", emitUpdate: false });
    }
    setSource(!source);
  }

  async function exportMd() {
    setNotice(null);
    if (!(await settle())) return;
    try {
      const result = await withApproval(() => api.exportNote(initial.id));
      if (result) setNotice({ tone: "ok", text: `Saved to ${result.path}` });
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function print() {
    setNotice(null);
    if (!(await settle())) return;
    try {
      await printItem("note", initial.id);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function move(folderId: string | null) {
    try {
      const next = await api.moveNote(initial.id, folderId);
      setNote(next);
      onChanged(next);
    } catch (e) {
      setNotice({ tone: "error", text: toUiError(e).message });
    }
  }

  async function restore(versionId: string) {
    if (!(await settle())) return;
    try {
      const next = await api.restoreNoteVersion(initial.id, versionId, saved.current.revision);
      const before = linkedTitle.current;
      showLoaded(next);
      setState({ kind: "saved" });
      setNotice({ tone: "ok", text: "Version restored. The text it replaced is kept in the history." });
      // The version may have had another title.
      linkedTitle.current = before;
      void relink();
    } catch (e) {
      const error = toUiError(e);
      if (error.code === "conflict") {
        blocked.current = true;
        setState({ kind: "conflict", revision: saved.current.revision + 1 });
      } else {
        setNotice({ tone: "error", text: error.message });
      }
    }
  }

  /** Moves #tags at the end of the title onto the note (Enter, or leaving the title). */
  function takeQuickTags() {
    const { text, tags } = splitQuickTags(draft.current.title);
    if (tags.length === 0) return;
    setTitle(text);
    draft.current.title = text;
    schedule();
    void labels.tagMany("note", [initial.id], tags, []);
  }

  return (
    <div
      className="note"
      onKeyDownCapture={(e) => {
        if (editor.view.dom.contains(e.target as Node) && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          if (suggest.current?.onKey(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
        }
        if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="note-main">
        <header className="note-header">
          <input
            className="note-title"
            aria-label="Note title"
            placeholder="Untitled"
            maxLength={200}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              draft.current.title = e.target.value;
              schedule();
            }}
            onFocus={() => {
              titling.current = true;
            }}
            onBlur={leaveTitle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void commitTitle();
                // Focus now, not on the next frame as Tiptap's focus command
                // does, so keys typed right after Enter land in the text.
                const { state, view } = editor;
                view.dispatch(state.tr.setSelection(Selection.atStart(state.doc)));
                view.focus();
              }
            }}
          />
          {quickTags.length > 0 && (
            <p className="note-quick-tags quick-tags" aria-live="polite">
              Enter adds
              {quickTags.map((t) => (
                <TagText key={t.toLowerCase()} name={t} />
              ))}
              as {quickTags.length === 1 ? "a tag" : "tags"}
            </p>
          )}
          <div className="note-meta">
            <label className="note-folder">
              <span className="label">Folder</span>
              <select
                className="field"
                value={note.folderId ?? ""}
                onChange={(e) => void move(e.target.value || null)}
              >
                <option value="">No folder</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <SaveStatus state={state} updatedAt={note.updatedAt} revision={note.revision} onRetry={() => void save()} />
            <p className="note-words mono">{wordSummary(text)}</p>
            <div className="note-actions">
              <button
                type="button"
                className="button button-quiet"
                aria-expanded={linksOpen}
                title="What links here, and what this note links to"
                onClick={() => {
                  setHistoryOpen(false);
                  onLinksOpen(!linksOpen);
                }}
              >
                Links
                {links && links.linkedFrom.length > 0 && (
                  <>
                    {" "}
                    <span className="note-link-count mono">{links.linkedFrom.length}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                className="button button-quiet"
                aria-expanded={historyOpen}
                onClick={() => {
                  onLinksOpen(false);
                  setHistoryOpen((open) => !open);
                }}
              >
                History
              </button>
              <button
                type="button"
                className="button button-quiet"
                title="Opens Chat with this note attached to your next message"
                onClick={() => {
                  // The model should read what is on screen: save it first.
                  void save().then(() => {
                    onAttachToChat({ id: note.id, title: draft.current.title });
                  });
                }}
              >
                Ask in chat
              </button>
              {onBeside && (
                <button
                  type="button"
                  className="button button-quiet"
                  title="Opens Chat with this note next to it"
                  onClick={() => {
                    void save().then(() => {
                      onBeside(note.id);
                    });
                  }}
                >
                  Beside chat
                </button>
              )}
              <button type="button" className="button button-quiet" onClick={() => void exportMd()}>
                Export .md
              </button>
              <button type="button" className="button button-quiet" title="Print, or save as a PDF" onClick={() => void print()}>
                PDF
              </button>
              <button type="button" className="button button-quiet button-danger" onClick={() => void trash()}>
                Move to trash
              </button>
            </div>
          </div>
          {notice && (
            <p className={notice.tone === "ok" ? "note-notice mono" : "notice-error"} role={notice.tone === "ok" ? "status" : "alert"}>
              {notice.text}
            </p>
          )}
          {state.kind === "conflict" && (
            <div className="note-conflict" role="alert">
              <p>
                This note was saved somewhere else since you opened it (it is now at revision {state.revision}). Your
                latest edits were not saved, and nothing was overwritten.
              </p>
              <div className="note-conflict-actions">
                <button type="button" className="button" onClick={() => void keepBoth()}>
                  Keep both: save mine as a new note
                </button>
                <button type="button" className="button button-quiet" onClick={() => void discardMine()}>
                  Discard mine and load the saved note
                </button>
              </div>
            </div>
          )}
        </header>
        <div className="note-toolbar" role="toolbar" aria-label="Formatting">
          {!source && <FormatButtons editor={editor} />}
          {!source && (
            <button
              type="button"
              className="tool mono"
              aria-label="Link to a note"
              title="Link to a note"
              onMouseDown={(e) => {
                e.preventDefault(); // keep the cursor in the editor
              }}
              onClick={() => {
                editor.view.focus();
                editor.view.dispatch(editor.state.tr.insertText("[["));
              }}
            >
              [[
            </button>
          )}
          {!source && (
            <>
              <button
                type="button"
                className="tool mono"
                title="Add an image. You can also paste or drop one into the note"
                onMouseDown={(e) => {
                  e.preventDefault(); // keep the cursor in the editor
                }}
                onClick={() => imagePicker.current?.click()}
              >
                Image
              </button>
              <input
                ref={imagePicker}
                type="file"
                accept={IMAGE_TYPES.join(",")}
                multiple
                hidden
                aria-label="Image files"
                onChange={(e) => {
                  const files = imageFiles(e.target.files);
                  e.target.value = ""; // the same file can be picked again
                  if (files.length > 0) void insertImages(files);
                }}
              />
            </>
          )}
          <button
            type="button"
            className="tool mono tool-source"
            aria-pressed={source}
            title="Show the note as Markdown text"
            onClick={toggleSource}
          >
            Markdown
          </button>
        </div>
        <div className="note-scroll">
          {source && (
            <div className="note-editor">
              <SourceEditor
                key={loads}
                initial={draft.current.body}
                onChange={(text) => {
                  draft.current.body = text;
                  setText(text);
                  schedule();
                }}
                onImages={async (files) =>
                  (await keepImages(files)).map(({ src, alt }) => `![${alt}](${src})`).join(" ")
                }
              />
            </div>
          )}
          {/* Kept mounted (only hidden) so the rich editor keeps its state. */}
          <EditorContent editor={editor} className="note-editor" hidden={source} />
        </div>
        {!source && <LinkSuggest ref={suggest} editor={editor} notes={notes.filter((n) => n.id !== initial.id)} />}
      </div>
      {linksOpen && !historyOpen && (
        <LinksPanel
          links={links}
          onOpen={(id) => void openNote(id)}
          onCreate={(t) => void createLinked(t)}
          onClose={() => {
            onLinksOpen(false);
          }}
        />
      )}
      {historyOpen && (
        <HistoryPanel
          noteId={initial.id}
          revision={note.revision}
          onRestore={(id) => void restore(id)}
          onClose={() => {
            setHistoryOpen(false);
          }}
        />
      )}
    </div>
  );
}

function SaveStatus({
  state,
  updatedAt,
  revision,
  onRetry,
}: {
  state: SaveState;
  updatedAt: string;
  revision: number;
  onRetry: () => void;
}) {
  const text =
    state.kind === "saving"
      ? "Saving…"
      : state.kind === "pending"
        ? "Edited"
        : state.kind === "saved"
          ? `Saved ${savedAt(updatedAt)} · rev ${String(revision)}`
          : state.kind === "conflict"
            ? "Not saved: changed elsewhere"
            : "Not saved";
  return (
    <p className="note-status mono" data-state={state.kind} role="status" aria-live="polite">
      {text}
      {state.kind === "failed" && (
        <>
          <span className="visually-hidden">: {state.message}</span>
          <button type="button" className="link-button" onClick={onRetry} title={state.message}>
            Retry
          </button>
        </>
      )}
    </p>
  );
}

const TOOLS = [
  { id: "bold", label: "B", name: "Bold", run: (e: Editor) => e.chain().focus().toggleBold().run() },
  { id: "italic", label: "I", name: "Italic", run: (e: Editor) => e.chain().focus().toggleItalic().run() },
  { id: "strike", label: "S", name: "Strikethrough", run: (e: Editor) => e.chain().focus().toggleStrike().run() },
  { id: "code", label: "`", name: "Inline code", run: (e: Editor) => e.chain().focus().toggleCode().run() },
  { id: "h1", label: "H1", name: "H1 heading", run: (e: Editor) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { id: "h2", label: "H2", name: "H2 heading", run: (e: Editor) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { id: "h3", label: "H3", name: "H3 heading", run: (e: Editor) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { id: "bulletList", label: "•", name: "Bulleted list", run: (e: Editor) => e.chain().focus().toggleBulletList().run() },
  { id: "orderedList", label: "1.", name: "1. Numbered list", run: (e: Editor) => e.chain().focus().toggleOrderedList().run() },
  { id: "blockquote", label: ">", name: "Quote", run: (e: Editor) => e.chain().focus().toggleBlockquote().run() },
  { id: "codeBlock", label: "{}", name: "Code block", run: (e: Editor) => e.chain().focus().toggleCodeBlock().run() },
] as const;

function FormatButtons({ editor }: { editor: Editor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bulletList: e.isActive("bulletList"),
      orderedList: e.isActive("orderedList"),
      blockquote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
    }),
  });
  return (
    <>
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          type="button"
          className="tool mono"
          aria-label={tool.name}
          title={tool.name}
          aria-pressed={active[tool.id]}
          onMouseDown={(e) => {
            e.preventDefault(); // keep the selection in the editor
          }}
          onClick={() => {
            tool.run(editor);
          }}
        >
          {tool.label}
        </button>
      ))}
    </>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  api,
  toUiError,
  type ChatEvent,
  type Conversation,
  type Message,
  type ModelChoice,
  type Note,
  type OllamaStatus,
  type SummaryProgress,
  type UiError,
} from "../api/client";
import { Contours } from "../living/Contours";
import { living } from "../living/engine";
import { IDLE, type ChatActivity } from "../living/modelState";
import { useLabels } from "../organize/labels";
import { splitQuickTags } from "../organize/quickTag";
import { ITEMS_RESTORED, useOfferUndo } from "../organize/undo";
import { useApproval } from "../permissions/ApprovalProvider";
import { usePrint } from "../shell/print";
import type { CloudCheck } from "../shell/cloud";
import type { OllamaCheck } from "../shell/ollama";
import { Composer, type NoteRef } from "./Composer";
import { ConversationHeader } from "./ConversationHeader";
import { ChatTrashView } from "./ChatTrashView";
import { ConversationList } from "./ConversationList";
import { FindBar } from "./FindBar";
import { OllamaNotice } from "./OllamaNotice";
import { SIDE_DEFAULT, SideNote } from "./SideNote";
import { Transcript } from "./Transcript";
import { playSound, useSoundWhen } from "../sound";

interface Props {
  ollama: OllamaCheck;
  cloud: CloudCheck;
  /** The local model new conversations start with. */
  defaultModel: string | null;
  onModelUsed: (model: string) => void;
  onOpenSettings: () => void;
  /** Opens a note in the Notes section. */
  onOpenNote: (noteId: string) => void;
  /** A note the Notes section asked to attach to the next message. */
  incomingNote?: { note: NoteRef; seq: number } | null;
  /** Home asked to open a conversation (null: a new one). Handled once per `seq`. */
  openRequest?: { id: string | null; seq: number } | null;
  focusOnMount: boolean;
  /** The chat that was open when Kelume last closed, which App reopens at start (v1.2.1). */
  restoreId?: string | null;
  /**
   * False while another section is open. The chat stays mounted then, so a
   * reply being written keeps streaming in, with its clock and Stop button.
   */
  active?: boolean;
  /** Tells the shell what the chat is doing, for the living graphics. */
  onActivity?: (activity: ChatActivity) => void;
  /** A reply finished while Chat was not on screen (v1.2.2): for the reply notice. */
  onReplyFinishedAway?: (conversationId: string, title: string) => void;
  /** Opens the chat trash, for example from Ctrl+K; changes on every request (v1.3.2). */
  trashRequest?: number | null;
  /** The note open beside the chat (v1.4.2): null when closed, `noteId` null while one is picked. */
  side?: { noteId: string | null } | null;
  onSide?: (side: { noteId: string | null } | null) => void;
  onAttachToChat?: (note: NoteRef) => void;
}

/** Where the summary of one chat stands (v1.4.2). */
type Summary =
  | { kind: "writing"; progress: SummaryProgress | null }
  /** Made while another chat was on screen. */
  | { kind: "made"; note: Note }
  | { kind: "failed"; message: string };

/** Text received so far for a reply that is still being written. */
interface LiveReply {
  conversationId: string;
  replyId: string;
  content: string;
  thinking: string;
}

const SEARCH_DELAY_MS = 150;

export function ChatSection({
  ollama,
  cloud,
  defaultModel,
  onModelUsed,
  onOpenSettings,
  onOpenNote,
  incomingNote = null,
  openRequest = null,
  restoreId = null,
  focusOnMount,
  active = true,
  onActivity,
  onReplyFinishedAway,
  trashRequest = null,
  side = null,
  onSide,
  onAttachToChat,
}: Props) {
  const withApproval = useApproval();
  const printItem = usePrint();
  /** Where the last export of a chat went (v1.4.3). */
  const [exported, setExported] = useState<{ id: string; path: string } | null>(null);
  const offerUndo = useOfferUndo();
  const labels = useLabels();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  /** Conversations in the trash (v1.3.2), and whether the trash is on screen. */
  const [trash, setTrash] = useState<Conversation[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** null = a new, unsaved conversation. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  /** The model picked for the new conversation, if the user picked one. */
  const [draftChoice, setDraftChoice] = useState<ModelChoice | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  useSoundWhen(error !== null, "error");
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  // What the newest reply in progress is doing; only read while one is.
  const [replyPhase, setReplyPhase] = useState<"thinking" | "speaking">("thinking");
  const [replyFromCloud, setReplyFromCloud] = useState(false);
  const [replyModel, setReplyModel] = useState<string | null>(null);
  /** When the last piece of text arrived, to follow the real token rate. */
  const lastText = useRef<{ at: number; rate: number | null }>({ at: 0, rate: null });
  const [draftSending, setDraftSending] = useState(false);
  /** Replies saved as notes in this session, by message id. */
  const [savedNotes, setSavedNotes] = useState<ReadonlyMap<string, Note>>(new Map());

  // Refs let stream callbacks, which outlive renders, see the current view.
  const selectedRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    selectedRef.current = selectedId;
  }, [selectedId]);
  const loadRequest = useRef(0);
  const live = useRef(new Map<string, LiveReply>()); // by reply id
  const flushScheduled = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Opened by keyboard shortcut: move focus to the heading so it is announced.
  // On mount and each time the section is shown again; the header re-mounts
  // when the conversation changes.
  useEffect(() => {
    if (active && focusOnMount) heading.current?.focus();
  }, [active, focusOnMount]);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const models = useMemo(() => ollama.status?.models.map((m) => m.name) ?? [], [ollama.status]);
  const cloudModels = cloud.status?.models ?? [];
  // A new conversation starts with the user's pick, else the last local
  // model used if it is still installed, else the first installed one.
  // Cloud is never the default: it is always the user's explicit choice.
  const draftLocal = defaultModel && models.includes(defaultModel) ? defaultModel : (models[0] ?? null);
  const draft: ModelChoice | null =
    draftChoice && (draftChoice.provider === "anthropic" || models.includes(draftChoice.model))
      ? draftChoice
      : draftLocal
        ? { provider: "ollama", model: draftLocal }
        : null;
  const choice: ModelChoice | null = selected
    ? selected.model
      ? { provider: selected.provider === "anthropic" ? "anthropic" : "ollama", model: selected.model }
      : null
    : draft;

  // ---- Loading -----------------------------------------------------------

  const reloadList = useCallback((q: string) => {
    api
      .conversations(q)
      .then(setConversations)
      .catch((e: unknown) => {
        setError(toUiError(e));
      });
  }, []);

  const reloadTrash = useCallback(() => {
    api.trashedConversations().then(setTrash, (e: unknown) => {
      setError(toUiError(e));
    });
  }, []);

  useEffect(() => {
    reloadTrash();
  }, [reloadTrash]);

  // Undo (or a restore anywhere) puts chats back: show them again.
  useEffect(() => {
    function onRestored(event: Event) {
      if ((event as CustomEvent<{ kind: string }>).detail.kind !== "chat") return;
      reloadList(query);
      reloadTrash();
    }
    window.addEventListener(ITEMS_RESTORED, onRestored);
    return () => {
      window.removeEventListener(ITEMS_RESTORED, onRestored);
    };
  }, [query, reloadList, reloadTrash]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a request from outside the section
    if (trashRequest !== null) setTrashOpen(true);
  }, [trashRequest]);

  const replying = busyIds.size > 0;
  useEffect(() => {
    onActivity?.(replying ? { phase: replyPhase, cloud: replyFromCloud, model: replyModel } : IDLE);
    if (!replying) living.setTokenRate(null);
  }, [replying, replyPhase, replyFromCloud, replyModel, onActivity]);

  useEffect(() => {
    const timer = setTimeout(() => {
      reloadList(query);
    }, query ? SEARCH_DELAY_MS : 0);
    return () => {
      clearTimeout(timer);
    };
  }, [query, reloadList]);

  /** Shows live text on replies that are still streaming. */
  const withLiveText = useCallback(
    (list: Message[]) =>
      list.map((m) => {
        const reply = live.current.get(m.id);
        return reply ? { ...m, content: reply.content, thinking: reply.thinking || null } : m;
      }),
    [],
  );

  const openConversation = useCallback(
    (id: string | null) => {
      setError(null);
      setTrashOpen(false);
      setSelectedId(id);
      const request = ++loadRequest.current;
      if (id === null) {
        setMessages([]);
        return;
      }
      api
        .messages(id)
        .then((list) => {
          if (request === loadRequest.current) setMessages(withLiveText(list));
        })
        .catch((e: unknown) => {
          if (request === loadRequest.current) setError(toUiError(e));
        });
    },
    [withLiveText],
  );

  // ---- Streaming ---------------------------------------------------------

  const flush = useCallback(() => {
    flushScheduled.current = false;
    setMessages(withLiveText);
  }, [withLiveText]);

  /** Coalesces token updates into at most one render per frame. */
  const scheduleFlush = useCallback(() => {
    if (flushScheduled.current) return;
    flushScheduled.current = true;
    requestAnimationFrame(flush);
  }, [flush]);

  const setBusy = useCallback((conversationId: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(conversationId);
      else next.delete(conversationId);
      return next;
    });
  }, []);

  /** Follows how fast text arrives (about four characters to a token) for the Nucleus's pulse. */
  const trackTokenRate = useCallback((text: string) => {
    const now = performance.now();
    const last = lastText.current;
    if (last.at > 0 && now > last.at) {
      const instant = text.length / 4 / ((now - last.at) / 1000);
      last.rate = last.rate === null ? instant : last.rate * 0.8 + instant * 0.2;
      living.setTokenRate(last.rate);
    }
    last.at = now;
  }, []);

  /**
   * Handles the events of one reply. `fromDraft` is true for a new
   * conversation; `editedId` is the message an edit replaces, which goes
   * from the view with everything after it.
   */
  const eventHandler = useCallback(
    (fromDraft: boolean, editedId: string | null = null) => {
      let reply: LiveReply | null = null;
      return (event: ChatEvent) => {
        if (event.kind === "started") {
          const { conversation, user, reply: started } = event;
          // A continued reply starts with the text it already has.
          reply = {
            conversationId: conversation.id,
            replyId: started.id,
            content: started.content,
            thinking: started.thinking ?? "",
          };
          live.current.set(started.id, reply);
          setBusy(conversation.id, true);
          setReplyPhase("thinking");
          setReplyFromCloud(started.provider === "anthropic");
          setReplyModel(started.model);
          lastText.current = { at: 0, rate: null };
          living.setTokenRate(null);
          setConversations((prev) => [conversation, ...prev.filter((c) => c.id !== conversation.id)]);
          const viewing = selectedRef.current === conversation.id || (fromDraft && selectedRef.current === null);
          if (viewing) {
            if (fromDraft) {
              selectedRef.current = conversation.id;
              // Any load still in flight was for the draft view.
              loadRequest.current++;
              setSelectedId(conversation.id);
            }
            setMessages((prev) => {
              // Continuing: the reply is already there and grows in place.
              if (prev.some((m) => m.id === started.id)) return prev.map((m) => (m.id === started.id ? started : m));
              const cut = editedId === null ? -1 : prev.findIndex((m) => m.id === editedId);
              // An edit replaces its message and everything after it; a
              // retry or regenerate replaces the reply at the end.
              const kept =
                cut >= 0
                  ? prev.slice(0, cut)
                  : user
                    ? prev
                    : prev.filter((m, i) => !(i === prev.length - 1 && m.role === "assistant"));
              return [...kept, ...(user ? [user] : []), started];
            });
          }
          return;
        }
        if (!reply) return;
        if (event.kind === "thinking") reply.thinking += event.text;
        else {
          reply.content += event.text;
          setReplyPhase("speaking");
          trackTokenRate(event.text);
        }
        scheduleFlush();
      };
    },
    [scheduleFlush, setBusy, trackTokenRate],
  );

  // Read by stream callbacks that outlive renders.
  const awayRef = useRef({ active, titles: new Map<string, string>(), notify: onReplyFinishedAway });
  useLayoutEffect(() => {
    awayRef.current.active = active;
    awayRef.current.notify = onReplyFinishedAway;
    awayRef.current.titles = new Map(conversations.map((c) => [c.id, c.title]));
  }, [active, onReplyFinishedAway, conversations]);

  /** Shows the reply's final state, and forgets its live text. */
  const settle = useCallback(
    (final: Message) => {
      live.current.delete(final.id);
      setBusy(final.conversationId, false);
      const away = awayRef.current;
      if (final.status === "complete" && !away.active) {
        away.notify?.(final.conversationId, away.titles.get(final.conversationId) ?? "Your chat");
      }
      if (final.status === "complete") playSound("reply");
      else if (final.status === "failed") playSound("error");
      setMessages((prev) => prev.map((m) => (m.id === final.id ? final : m)));
    },
    [setBusy],
  );

  /**
   * The model titles a new conversation after its first reply, and later
   * updates the title when the topic moves on (never one the user typed).
   * Quietly: when it cannot, the title stays as it is.
   */
  function nameConversation(conversationId: string) {
    api
      .nameConversation(conversationId)
      .then((named) => {
        if (named) setConversations((prev) => prev.map((c) => (c.id === named.id ? named : c)));
      })
      .catch(() => undefined);
  }

  async function send(typed: string, notes: NoteRef[], searchChats: boolean): Promise<boolean> {
    if (!choice) return false;
    // Quick tag (v1.3.3): #tags at the end tag the chat and are not sent.
    const { text, tags: quickTags } = splitQuickTags(typed);
    playSound("send");
    setError(null);
    const conversationId = selectedId;
    if (conversationId === null) setDraftSending(true);
    const noteIds = notes.map((n) => n.id);
    try {
      const run = (exclude: string[]) =>
        api.sendMessage(conversationId, choice, text, noteIds, searchChats, exclude, eventHandler(conversationId === null));
      // A cloud message shows the consent screen first; local ones never ask.
      const pending = choice.provider === "anthropic" ? withApproval(run) : run([]);
      if (choice.provider === "ollama") onModelUsed(choice.model);
      const final = await pending;
      if (final === null) return false; // denied: nothing was sent or saved
      settle(final);
      if (quickTags.length > 0) void labels.tagMany("chat", [final.conversationId], quickTags, []);
      // The core decides whether the title needs writing or updating.
      if (choice.provider === "ollama" && final.status === "complete") nameConversation(final.conversationId);
      return true;
    } catch (e) {
      setError(toUiError(e));
      return false;
    } finally {
      if (conversationId === null) setDraftSending(false);
      if (choice.provider === "anthropic") cloud.refresh();
      // The reply loaded (or kept) the model in memory: the Nucleus reads that from Ollama.
      else ollama.refresh();
      reloadList(query);
    }
  }

  /** Retries the failed last reply, with the conversation's model or `other` once. */
  async function retry(other: ModelChoice | null) {
    if (!selectedId) return;
    setError(null);
    const toCloud = (other ?? choice)?.provider === "anthropic";
    try {
      const run = (exclude: string[]) => api.retryReply(selectedId, other, exclude, eventHandler(false));
      const final = toCloud ? await withApproval(run) : await run([]);
      if (final) settle(final);
    } catch (e) {
      setError(toUiError(e));
    } finally {
      if (toCloud) cloud.refresh();
      else ollama.refresh();
    }
  }

  /** Continues the last reply, cut off at its length limit. */
  async function continueReply() {
    if (!selectedId) return;
    setError(null);
    const toCloud = choice?.provider === "anthropic";
    try {
      const run = (exclude: string[]) => api.continueReply(selectedId, exclude, eventHandler(false));
      const final = toCloud ? await withApproval(run) : await run([]);
      if (final) settle(final);
    } catch (e) {
      setError(toUiError(e));
    } finally {
      if (toCloud) cloud.refresh();
      else ollama.refresh();
    }
  }

  /** Sends one of the user's messages again with new text. Resolves false if nothing was sent. */
  async function editMessage(message: Message, text: string): Promise<boolean> {
    if (!selectedId) return false;
    setError(null);
    const toCloud = choice?.provider === "anthropic";
    try {
      const run = (exclude: string[]) =>
        api.editMessage(selectedId, message.id, text, exclude, eventHandler(false, message.id));
      const final = toCloud ? await withApproval(run) : await run([]);
      if (final === null) return false; // denied: nothing changed
      settle(final);
      return true;
    } catch (e) {
      setError(toUiError(e));
      return false;
    } finally {
      if (toCloud) cloud.refresh();
      else ollama.refresh();
      reloadList(query);
    }
  }

  // The transcript's turns are memoized, so they get stable callbacks that
  // call the latest version of each action.
  const actions = useRef({ editMessage, retry, continueReply });
  useLayoutEffect(() => {
    actions.current = { editMessage, retry, continueReply };
  });
  const onEdit = useCallback((message: Message, text: string) => actions.current.editMessage(message, text), []);
  const onRegenerate = useCallback(() => void actions.current.retry(null), []);
  const onContinue = useCallback(() => void actions.current.continueReply(), []);

  // Stable, so streaming text does not re-render every turn.
  const saveAsNote = useCallback((message: Message) => {
    setError(null);
    api.saveReplyAsNote(message.id, null).then(
      (note) => {
        setSavedNotes((prev) => new Map(prev).set(message.id, note));
      },
      (e: unknown) => {
        setError(toUiError(e));
      },
    );
  }, []);

  // ---- Note beside, and summaries (v1.4.2) --------------------------------

  const [sideWidth, setSideWidth] = useState(SIDE_DEFAULT);
  const [summaries, setSummaries] = useState<ReadonlyMap<string, Summary>>(new Map());
  const setSummary = useCallback((id: string, summary: Summary | null) => {
    setSummaries((prev) => {
      const next = new Map(prev);
      if (summary) next.set(id, summary);
      else next.delete(id);
      return next;
    });
  }, []);
  const setSideNote = useCallback(
    (noteId: string | null) => {
      onSide?.({ noteId });
    },
    [onSide],
  );

  async function summarize(id: string) {
    setSummary(id, { kind: "writing", progress: null });
    try {
      const note = await api.summarizeChat(id, (progress) => {
        setSummary(id, { kind: "writing", progress });
      });
      // Shown beside the chat if it is still the one on screen.
      if (note && selectedRef.current === id) {
        setSideNote(note.id);
        setSummary(id, null);
      } else setSummary(id, note ? { kind: "made", note } : null);
    } catch (e) {
      setSummary(id, { kind: "failed", message: toUiError(e).message });
    }
  }

  function stop() {
    if (!selectedId) return;
    api.stopReply(selectedId).catch((e: unknown) => {
      setError(toUiError(e));
    });
  }

  // ---- Conversation actions ----------------------------------------------

  /**
   * Ctrl+F: the conversation the find bar was opened in (it closes when
   * another one opens), and a count that makes each press open it afresh.
   */
  const [finding, setFinding] = useState<{ conversationId: string; press: number } | null>(null);
  const main = useRef<HTMLElement>(null);
  /** Where the newest turn's node sits in the chat, for the contours' hill. */
  const newestReplyPosition = useCallback(() => {
    const area = main.current?.getBoundingClientRect();
    const node = main.current?.querySelector(".turn:last-child .turn-node")?.getBoundingClientRect();
    if (!area || !node || area.width === 0 || area.height === 0) return { x: 0.2, y: 0.55 };
    const clamp = (n: number) => Math.min(0.95, Math.max(0.05, n));
    return { x: clamp((node.left - area.left) / area.width), y: clamp((node.top - area.top + 10) / area.height) };
  }, []);
  const closeFind = useCallback(() => {
    setFinding(null);
  }, []);

  const startNew = useCallback(() => {
    openConversation(null);
  }, [openConversation]);

  // The contours canvas is skipped while Chat is hidden; draw it once on return.
  useEffect(() => {
    if (active) living.redraw();
  }, [active]);

  // Remember the open chat, so the next start reopens it (App sends the
  // restore as an open request). Failing to remember is harmless.
  const remembering = useRef(restoreId === null);
  useEffect(() => {
    if (selectedId === null && !remembering.current) return; // still waiting for the restore
    remembering.current = true;
    api.setLastConversation(selectedId).catch(() => undefined);
  }, [selectedId]);

  const handledRequest = useRef(0);
  useEffect(() => {
    if (!openRequest || openRequest.seq === handledRequest.current) return;
    handledRequest.current = openRequest.seq;
    openConversation(openRequest.id);
  }, [openRequest, openConversation]);

  useEffect(() => {
    if (!active) return;
    function onKey(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        startNew();
      } else if (key === "f") {
        // Ours, not the web view's own find: it would also search the sidebar.
        event.preventDefault();
        const conversationId = selectedRef.current;
        if (conversationId) setFinding((f) => ({ conversationId, press: (f?.press ?? 0) + 1 }));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [startNew, active]);

  async function chooseModel(next: ModelChoice) {
    setError(null);
    if (!selected) {
      setDraftChoice(next);
      return;
    }
    // Show the new model at once, so a message sent before the core answers
    // goes to the model the picker shows; put the old one back on failure.
    const before = selected;
    const apply = (c: Conversation) => {
      setConversations((prev) => prev.map((p) => (p.id === c.id ? c : p)));
    };
    apply({ ...before, provider: next.provider, model: next.model });
    try {
      apply(await api.setConversationModel(before.id, next));
      if (next.provider === "ollama") onModelUsed(next.model);
    } catch (e) {
      apply(before);
      setError(toUiError(e));
    }
  }

  async function rename(title: string): Promise<boolean> {
    if (!selected) return false;
    try {
      const updated = await api.renameConversation(selected.id, title);
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setError(null);
      return true;
    } catch (e) {
      setError(toUiError(e));
      return false;
    }
  }

  /** Moves the open chat to the trash, with Undo; nothing asks, nothing is lost (v1.3.2). */
  async function remove() {
    if (!selected) return;
    try {
      await api.trashItems("chat", [selected.id]);
      trashed([selected.id]);
      offerUndo("chat", [selected.id], `“${selected.title}” moved to the trash`);
    } catch (e) {
      setError(toUiError(e));
    }
  }

  async function exportChat(id: string) {
    setError(null);
    try {
      const done = await withApproval(() => api.exportItems("chat", [id]));
      if (done) setExported({ id, path: done.path });
    } catch (e) {
      setError(toUiError(e));
    }
  }

  async function printChat(id: string) {
    setError(null);
    try {
      await printItem("chat", id);
    } catch (e) {
      setError(toUiError(e));
    }
  }

  /** Chats that just went to the trash leave the list (and the screen). */
  function trashed(ids: string[]) {
    setConversations((prev) => prev.filter((c) => !ids.includes(c.id)));
    if (selectedId !== null && ids.includes(selectedId)) openConversation(null);
    reloadTrash();
  }

  // ---- Render ------------------------------------------------------------

  const busy = selectedId === null ? draftSending : busyIds.has(selectedId);
  const blockedReason =
    choice?.provider === "anthropic"
      ? cloudBlockedReason(cloud.status)
      : sendBlockedReason(ollama.status, choice?.model ?? null);
  const lastReply = messages.at(-1);
  const canRetry =
    !busy && lastReply?.role === "assistant" && (lastReply.status === "failed" || lastReply.status === "interrupted");
  // "Try with Claude": only a proposal, after a local reply failed, and only
  // when cloud models can be used. The conversation itself stays local.
  const escalationModel = cloud.status?.available ? cloud.status.escalationModel : null;
  const escalation: ModelChoice | null =
    canRetry && lastReply.provider !== "anthropic" && choice?.provider !== "anthropic" && escalationModel
      ? { provider: "anthropic", model: escalationModel }
      : null;
  const escalationLabel = cloudModels.find((m) => m.id === escalation?.model)?.label ?? "Claude";
  const cloudCost = messages.reduce((sum, m) => sum + (m.usage?.costNanoUsd ?? 0), 0);
  const cloudLabel = cloudModels.find((m) => m.id === choice?.model)?.label ?? choice?.model;

  const summary = selectedId === null ? undefined : summaries.get(selectedId);

  return (
    <div className="chat" hidden={!active} data-beside={side ? true : undefined}>
      <ConversationList
        conversations={conversations}
        query={query}
        onQuery={setQuery}
        selectedId={selectedId}
        onSelect={openConversation}
        onNew={startNew}
        busyIds={busyIds}
        trashCount={trash.length}
        trashOpen={trashOpen}
        onOpenTrash={() => {
          reloadTrash();
          setTrashOpen(true);
        }}
        onTrashed={trashed}
      />
      {trashOpen && (
        <section className="chat-main chat-trash">
          <ChatTrashView
            conversations={trash}
            onChanged={() => {
              reloadTrash();
              reloadList(query);
            }}
          />
        </section>
      )}
      <section
        hidden={trashOpen}
        className="chat-main"
        aria-labelledby="chat-heading"
        ref={main}
        onScrollCapture={() => {
          living.redraw();
        }}
      >
        <Contours focus={newestReplyPosition} />
        <ConversationHeader
          key={selectedId ?? "new"}
          conversation={selected}
          choice={choice}
          models={models}
          cloud={cloud.status}
          cloudCost={cloudCost}
          busy={busy}
          onModel={(m) => void chooseModel(m)}
          onRename={rename}
          onDelete={() => void remove()}
          onExport={() => {
            if (selectedId !== null) void exportChat(selectedId);
          }}
          onPrint={() => {
            if (selectedId !== null) void printChat(selectedId);
          }}
          beside={side !== null}
          onBeside={() => {
            onSide?.(side ? null : { noteId: null });
          }}
          onSummarize={
            selectedId !== null && messages.length > 0 && !busy && summary?.kind !== "writing"
              ? () => void summarize(selectedId)
              : null
          }
          headingRef={heading}
        />
        {exported !== null && exported.id === selectedId && (
          <p className="chat-summary" role="status">
            <span>Saved to {exported.path}</span>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setExported(null);
              }}
            >
              Dismiss
            </button>
          </p>
        )}
        {selectedId !== null && summary?.kind === "writing" && (
          <p className="chat-summary" role="status">
            <span>
              Writing a summary on this PC…
              {summary.progress && summary.progress.total > 1 && (
                <span className="mono">
                  {" "}
                  step {summary.progress.done + 1} of {summary.progress.total}
                </span>
              )}
            </span>
            <button type="button" className="link-button" onClick={() => void api.stopSummary(selectedId)}>
              Stop summary
            </button>
          </p>
        )}
        {selectedId !== null && summary?.kind === "made" && (
          <p className="chat-summary" role="status">
            <span>Summary saved as the note “{summary.note.title}”.</span>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setSideNote(summary.note.id);
                setSummary(selectedId, null);
              }}
            >
              Open beside
            </button>
          </p>
        )}
        {summary?.kind === "failed" && (
          <p className="notice-error chat-error" role="alert">
            {summary.message}
          </p>
        )}
        {finding?.conversationId === selectedId && messages.length > 0 && (
          <FindBar key={finding.press} root={main} content={messages} onClose={closeFind} />
        )}
        {error && (
          <p className="notice-error chat-error" role="alert">
            {error.message}
          </p>
        )}
        {choice?.provider !== "anthropic" &&
          ollama.status &&
          (ollama.status.state !== "ready" || ollama.status.models.length === 0) && <OllamaNotice check={ollama} />}
        {choice?.provider === "anthropic" && blockedReason !== null && (
          <div className="notice-error chat-error" role="note">
            <p>{blockedReason}</p>
            <button type="button" className="button" onClick={onOpenSettings}>
              Open Settings
            </button>
          </div>
        )}
        {messages.length > 0 ? (
          <Transcript
            messages={messages}
            onRetry={() => void retry(null)}
            canRetry={canRetry}
            escalation={
              escalation
                ? {
                    label: escalationLabel,
                    run: () => void retry(escalation),
                  }
                : null
            }
            onOpenSettings={onOpenSettings}
            onOpenNote={onOpenNote}
            onOpenChat={(id) => {
              // A search in the list could hide it; show every chat again.
              if (!conversations.some((c) => c.id === id)) setQuery("");
              openConversation(id);
            }}
            savedNotes={savedNotes}
            onSaveAsNote={saveAsNote}
            onRegenerate={onRegenerate}
            onContinue={onContinue}
            onEdit={onEdit}
            idle={!busy}
            blockedReason={blockedReason}
          />
        ) : (
          <div className="transcript transcript-empty">
            {blockedReason === null && choice?.provider === "ollama" && (
              <p className="hint">
                Replies come from {choice.model}, running on this PC through Ollama. Nothing you write here leaves
                this computer.
              </p>
            )}
            {blockedReason === null && choice?.provider === "anthropic" && (
              <p className="hint">
                Replies come from {cloudLabel}, at Anthropic, outside this PC. Before each message Kelume shows exactly
                what would be sent and what it may cost, and sends nothing until you allow it.
              </p>
            )}
          </div>
        )}
        <Composer
          busy={busy}
          blockedReason={blockedReason}
          onSend={send}
          onStop={stop}
          incoming={incomingNote}
          cloud={choice?.provider === "anthropic"}
        />
      </section>
      {/* Only while Chat is on screen: Notes must not edit the same note at the same time. */}
      {active && side && (
        <SideNote
          noteId={side.noteId}
          onNoteId={setSideNote}
          onClose={() => {
            onSide?.(null);
          }}
          width={sideWidth}
          onWidth={setSideWidth}
          onOpenInNotes={onOpenNote}
          onAttachToChat={(note) => onAttachToChat?.(note)}
        />
      )}
    </div>
  );
}

function cloudBlockedReason(status: CloudCheck["status"]): string | null {
  if (status === null) return "Checking cloud models…";
  return status.available ? null : (status.unavailableReason ?? "Cloud models are not available.");
}

function sendBlockedReason(status: OllamaStatus | null, model: string | null): string | null {
  if (status === null) return "Looking for Ollama…";
  if (status.state !== "ready") return "Ollama is not available";
  if (status.models.length === 0) return "No models installed in Ollama";
  if (!model) return "Pick a model first";
  return null;
}

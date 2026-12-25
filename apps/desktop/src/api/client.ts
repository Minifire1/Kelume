/**
 * The UI's only door into the core. Each function maps to one Rust command
 * in crates/api; the types come from Rust (src/api/bindings, generated).
 */
import { Channel, invoke } from "@tauri-apps/api/core";

import type { ApiError } from "./bindings/ApiError";
import type { AppInfo } from "./bindings/AppInfo";
import type { ApprovalAnswer } from "./bindings/ApprovalAnswer";
import type { ApprovalRequest } from "./bindings/ApprovalRequest";
import type { AuditChain } from "./bindings/AuditChain";
import type { AuditEntry } from "./bindings/AuditEntry";
import type { AuditExport } from "./bindings/AuditExport";
import type { AuditFilter } from "./bindings/AuditFilter";
import type { AuditPage } from "./bindings/AuditPage";
import type { BudgetInfo } from "./bindings/BudgetInfo";
import type { ChatEvent } from "./bindings/ChatEvent";
import type { CloudConsent } from "./bindings/CloudConsent";
import type { CloudModelInfo } from "./bindings/CloudModelInfo";
import type { CloudStatus } from "./bindings/CloudStatus";
import type { CloudUsage } from "./bindings/CloudUsage";
import type { ConsentMessage } from "./bindings/ConsentMessage";
import type { ColorSet } from "./bindings/ColorSet";
import type { Conversation } from "./bindings/Conversation";
import type { CustomColors } from "./bindings/CustomColors";
import type { Behaviours } from "./bindings/Behaviours";
import type { SoundPreferences } from "./bindings/SoundPreferences";
import type { TextSize } from "./bindings/TextSize";
import type { KeyCheck } from "./bindings/KeyCheck";
import type { Grant } from "./bindings/Grant";
import type { Message } from "./bindings/Message";
import type { ModelInfo } from "./bindings/ModelInfo";
import type { MotionPreference } from "./bindings/MotionPreference";
import type { OllamaStatus } from "./bindings/OllamaStatus";
import type { Preferences } from "./bindings/Preferences";
import type { ReplyLength } from "./bindings/ReplyLength";
import type { ReplyTime } from "./bindings/ReplyTime";
import type { ThemePreference } from "./bindings/ThemePreference";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import type { UsageEntry } from "./bindings/UsageEntry";
import type { DuplicateGroup } from "./bindings/DuplicateGroup";
import type { ImportPreview } from "./bindings/ImportPreview";
import type { ImportProgress } from "./bindings/ImportProgress";
import type { ImportResult } from "./bindings/ImportResult";
import type { Printable } from "./bindings/Printable";
import type { ItemTitle } from "./bindings/ItemTitle";
import type { MergeAddition } from "./bindings/MergeAddition";
import type { NoteLinks } from "./bindings/NoteLinks";
import type { SummaryProgress } from "./bindings/SummaryProgress";
import type { Relinked } from "./bindings/Relinked";
import type { MergedNotes } from "./bindings/MergedNotes";
import type { Folder } from "./bindings/Folder";
import type { Note } from "./bindings/Note";
import type { NoteSummary } from "./bindings/NoteSummary";
import type { NoteVersion } from "./bindings/NoteVersion";
import type { NoteVersionText } from "./bindings/NoteVersionText";
import type { NotesExport } from "./bindings/NotesExport";
import type { SearchHit } from "./bindings/SearchHit";
import type { SearchIndexStatus } from "./bindings/SearchIndexStatus";
import type { DataCounts } from "./bindings/DataCounts";
import type { DataExport } from "./bindings/DataExport";
import type { Diagnostics } from "./bindings/Diagnostics";
import type { MessageAttachment } from "./bindings/MessageAttachment";
import type { ItemColor } from "./bindings/ItemColor";
import type { ItemKind } from "./bindings/ItemKind";
import type { ItemLabels } from "./bindings/ItemLabels";
import type { TagInfo } from "./bindings/TagInfo";
import type { ChatGroup } from "./bindings/ChatGroup";
import type { ListName } from "./bindings/ListName";
import type { SmartList } from "./bindings/SmartList";
import type { SelectionExport } from "./bindings/SelectionExport";
import type { TrashRetention } from "./bindings/TrashRetention";

export type {
  NoteLinks,
  SummaryProgress,
  Relinked,
  DuplicateGroup,
  ImportPreview,
  ImportProgress,
  ImportResult,
  Printable,
  ItemTitle,
  MergeAddition,
  MergedNotes,
  ApiError,
  AppInfo,
  ApprovalAnswer,
  ApprovalRequest,
  AuditChain,
  AuditEntry,
  AuditExport,
  AuditFilter,
  AuditPage,
  BudgetInfo,
  Grant,
  ChatEvent,
  CloudConsent,
  CloudModelInfo,
  CloudStatus,
  CloudUsage,
  ConsentMessage,
  Conversation,
  KeyCheck,
  Message,
  ModelInfo,
  MotionPreference,
  ColorSet,
  CustomColors,
  Behaviours,
  SoundPreferences,
  TextSize,
  OllamaStatus,
  Preferences,
  ReplyLength,
  ReplyTime,
  ThemePreference,
  UpdateStatus,
  UsageEntry,
  Folder,
  Note,
  NoteSummary,
  NoteVersion,
  NoteVersionText,
  NotesExport,
  SearchHit,
  SearchIndexStatus,
  DataCounts,
  DataExport,
  Diagnostics,
  MessageAttachment,
  ItemColor,
  ItemKind,
  ItemLabels,
  TagInfo,
  ChatGroup,
  ListName,
  SmartList,
  SelectionExport,
  TrashRetention,
};

/** Where replies come from: `ollama` on this PC, `anthropic` in the cloud. */
export type Provider = "ollama" | "anthropic";

/** A model and the provider that serves it. */
export interface ModelChoice {
  provider: Provider;
  model: string;
}

/** An error from the core, or one raised before reaching it. */
export interface UiError {
  code: ApiError["code"] | "unexpected";
  message: string;
  approval?: ApprovalRequest;
}

function isApiError(value: unknown): value is ApiError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).code === "string" &&
    typeof (value as Record<string, unknown>).message === "string"
  );
}

export function toUiError(error: unknown): UiError {
  if (isApiError(error)) return error;
  const message = error instanceof Error ? error.message : String(error);
  return { code: "unexpected", message };
}

/** Fired after any command that can add an audit row, so open views refresh. */
export const AUDIT_CHANGED = "kelume:audit-changed";

/** Runs a command that may record a decision, then tells open views. */
async function recorded<T>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } finally {
    window.dispatchEvent(new Event(AUDIT_CHANGED));
  }
}

function channel(onEvent: (event: ChatEvent) => void): Channel<ChatEvent> {
  const ch = new Channel<ChatEvent>();
  ch.onmessage = onEvent;
  return ch;
}

/** What the notification-area menu asks for (v1.2.4). */
export type TrayAction = "newChat" | "newNote";

export const api = {
  /** Listens to the notification-area menu's New chat and New note. Returns nothing to stop: it lasts as long as the window. */
  watchTray: (onAction: (action: TrayAction) => void) => {
    const ch = new Channel<TrayAction>();
    ch.onmessage = onAction;
    return invoke<null>("watch_tray", { onAction: ch });
  },
  appInfo: () => invoke<AppInfo>("app_info"),
  preferences: () => invoke<Preferences>("preferences"),
  setTheme: (theme: ThemePreference) => recorded(invoke<Preferences>("set_theme", { theme })),
  setMotion: (motion: MotionPreference) => recorded(invoke<Preferences>("set_motion", { motion })),
  setColors: (colors: CustomColors) => recorded(invoke<Preferences>("set_colors", { colors })),
  setBehaviours: (behaviours: Behaviours) => recorded(invoke<Preferences>("set_behaviours", { behaviours })),
  setSound: (sound: SoundPreferences) => recorded(invoke<Preferences>("set_sound", { sound })),
  setTextSize: (size: TextSize) => recorded(invoke<Preferences>("set_text_size", { size })),
  /** Saves the zoom (percent) and applies it to the window. View state: not in the audit log. */
  setZoom: (zoom: number) => invoke<number>("set_zoom", { zoom }),
  /** Remembers the open chat (null: a new one) so Chat reopens it next start. Not audited. */
  setLastConversation: (conversationId: string | null) => invoke<null>("set_last_conversation", { conversationId }),
  setOllamaUrl: (url: string) => recorded(invoke<Preferences>("set_ollama_url", { url })),
  /** Applies to every reply written from now on, local and cloud. */
  setReplyLength: (length: ReplyLength) => recorded(invoke<Preferences>("set_reply_length", { length })),
  ollamaStatus: () => invoke<OllamaStatus>("ollama_status"),
  /** Loads an installed local model into memory now, so the next reply starts sooner (v1.2.3). Sends no user content. */
  loadModel: (model: string) => invoke<null>("load_model", { model }),
  /** Frees an installed local model's memory now (v1.2.5). Sends no user content. */
  unloadModel: (model: string) => invoke<null>("unload_model", { model }),
  /** Settings › Window › Close to tray (v1.2.5). */
  setCloseToTray: (enabled: boolean) => recorded(invoke<Preferences>("set_close_to_tray", { enabled })),
  /** Records that the welcome screen was closed; it is not shown again. */
  finishWelcome: () => recorded(invoke<Preferences>("finish_welcome")),

  /** Turns the automatic update check on or off; Check now works either way. */
  setUpdateCheck: (enabled: boolean) => recorded(invoke<Preferences>("set_update_check", { enabled })),
  /**
   * Whether a newer Kelume is out. Without `force` it sends nothing while the
   * check is off and reuses a recent answer; with it, GitHub is always asked.
   * A failed check resolves with `error` set.
   */
  checkForUpdate: (force: boolean) => invoke<UpdateStatus>("check_for_update", { force }),
  /** Opens a release page (or all releases) in the default browser. */
  openReleasePage: (version: string | null) => invoke<null>("open_release_page", { version }),
  /** Records that this version's "What's new" was closed. */
  finishWhatsNew: () => recorded(invoke<Preferences>("finish_whats_new")),

  /** Replies written since `since` (ISO 8601 UTC), for the Home activity ring. */
  replyTimes: (since: string) => invoke<ReplyTime[]>("reply_times", { since }),
  conversations: (query: string) => invoke<Conversation[]>("conversations", { query }),
  messages: (conversationId: string) => invoke<Message[]>("messages", { conversationId }),
  /**
   * Resolves with the reply in its final state; progress arrives on `onEvent`
   * first. A cloud model rejects with `approval_required` and the consent
   * screen first; `exclude` lists messages the user left out of it.
   * `notes` attaches notes by id: a copy of each goes with the message.
   * With `searchChats`, the core first searches the user's other chats for
   * the message and sends excerpts of what it finds with it (rejecting with
   * `invalid_input` when nothing matches).
   */
  sendMessage: (
    conversationId: string | null,
    choice: ModelChoice,
    text: string,
    notes: string[],
    searchChats: boolean,
    exclude: string[],
    onEvent: (event: ChatEvent) => void,
  ) =>
    recorded(
      invoke<Message>("send_message", {
        conversationId,
        provider: choice.provider,
        model: choice.model,
        text,
        notes,
        searchChats,
        exclude,
        onEvent: channel(onEvent),
      }),
    ),
  /**
   * Writes the last reply again: Retry after a failure, Regenerate after a
   * finished or stopped reply. With `choice`, a one-off retry with another
   * model ("Try with Claude").
   */
  retryReply: (
    conversationId: string,
    choice: ModelChoice | null,
    exclude: string[],
    onEvent: (event: ChatEvent) => void,
  ) =>
    recorded(
      invoke<Message>("retry_reply", {
        conversationId,
        provider: choice?.provider ?? null,
        model: choice?.model ?? null,
        exclude,
        onEvent: channel(onEvent),
      }),
    ),
  /**
   * Replaces one of the user's messages with `text` and writes a new reply
   * with the conversation's model. Every message after it is deleted. A cloud
   * model rejects with `approval_required` and the consent screen first.
   */
  editMessage: (
    conversationId: string,
    messageId: string,
    text: string,
    exclude: string[],
    onEvent: (event: ChatEvent) => void,
  ) =>
    recorded(
      invoke<Message>("edit_message", { conversationId, messageId, text, exclude, onEvent: channel(onEvent) }),
    ),
  /** Continues a reply cut off at its length limit; the new text is added to it. */
  continueReply: (conversationId: string, exclude: string[], onEvent: (event: ChatEvent) => void) =>
    recorded(invoke<Message>("continue_reply", { conversationId, exclude, onEvent: channel(onEvent) })),
  stopReply: (conversationId: string) => invoke<boolean>("stop_reply", { conversationId }),
  /** The local model titles a new conversation after its first reply; null keeps the title. */
  nameConversation: (conversationId: string) => invoke<Conversation | null>("name_conversation", { conversationId }),
  renameConversation: (conversationId: string, title: string) =>
    invoke<Conversation>("rename_conversation", { conversationId, title }),
  setConversationModel: (conversationId: string, choice: ModelChoice) =>
    recorded(
      invoke<Conversation>("set_conversation_model", { conversationId, provider: choice.provider, model: choice.model }),
    ),
  /** A finished reply becomes a new note, titled after its conversation. */
  saveReplyAsNote: (messageId: string, folderId: string | null) =>
    recorded(invoke<Note>("save_reply_as_note", { messageId, folderId })),
  /** For good, from the trash only. Sensitive: rejects with `approval_required` unless a grant covers it. */
  deleteConversation: (conversationId: string) => recorded(invoke<null>("delete_conversation", { conversationId })),
  /** Conversations in the trash, most recently trashed first (v1.3.2). */
  trashedConversations: () => invoke<Conversation[]>("trashed_conversations"),
  /** Sensitive. Resolves with how many conversations were deleted. */
  emptyChatTrash: () => recorded(invoke<number>("empty_chat_trash")),
  /** How long the trash keeps things. */
  trashRetention: () => invoke<TrashRetention>("trash_retention"),
  /** Moves chats or notes to the trash; resolves with how many moved. Recoverable. */
  trashItems: (kind: ItemKind, ids: string[]) => recorded(invoke<number>("trash_items", { kind, ids })),
  /** Takes chats or notes out of the trash (the undo of trashItems). */
  restoreItems: (kind: ItemKind, ids: string[]) => recorded(invoke<number>("restore_items", { kind, ids })),
  /** For good, from the trash only. Sensitive: one approval covers the selection. */
  deleteItems: (kind: ItemKind, ids: string[]) => recorded(invoke<number>("delete_items", { kind, ids })),
  /** Markdown files in a new folder. Sensitive: one approval covers the selection. */
  exportItems: (kind: ItemKind, ids: string[]) => recorded(invoke<SelectionExport>("export_items", { kind, ids })),

  /** Answers a request the core raised. Resolves with the standing grant it created, if any. */
  answerApproval: (requestId: string, answer: ApprovalAnswer) =>
    recorded(invoke<Grant | null>("answer_approval", { requestId, answer })),
  grants: () => invoke<Grant[]>("grants"),
  revokeGrant: (grantId: string) => recorded(invoke<Grant>("revoke_grant", { grantId })),
  auditLog: (filter: AuditFilter) => invoke<AuditPage>("audit_log", { filter }),
  verifyAuditLog: () => invoke<AuditChain>("verify_audit_log"),
  /** Sensitive: rejects with `approval_required` unless a grant covers it. */
  exportAuditLog: () => recorded(invoke<AuditExport>("export_audit_log")),

  /** While a key is saved, also checks that Anthropic can be reached (no content sent). */
  cloudStatus: () => invoke<CloudStatus>("cloud_status"),
  /** The key goes in once and never comes back out. */
  saveAnthropicKey: (key: string) => recorded(invoke<CloudStatus>("save_anthropic_key", { key })),
  checkAnthropicKey: () => recorded(invoke<KeyCheck>("check_anthropic_key")),
  removeAnthropicKey: () => recorded(invoke<CloudStatus>("remove_anthropic_key")),
  /** Raising the cap is critical: rejects with `approval_required` every time. */
  setSpendCap: (cents: number) => recorded(invoke<CloudStatus>("set_spend_cap", { cents })),
  cloudUsage: () => invoke<CloudUsage>("cloud_usage"),

  /** Pins, color marks and tags of every chat and note that has any (v1.3.0). */
  labels: () => invoke<ItemLabels[]>("labels"),
  tags: () => invoke<TagInfo[]>("tags"),
  setPinned: (kind: ItemKind, id: string, pinned: boolean) => invoke<ItemLabels>("set_pinned", { kind, id, pinned }),
  setColor: (kind: ItemKind, id: string, color: ItemColor | null) => invoke<ItemLabels>("set_color", { kind, id, color }),
  /** Replaces the item's tags; names are cleaned up by the core ("#Work" becomes "Work"). */
  setTags: (kind: ItemKind, id: string, tags: string[]) => invoke<ItemLabels>("set_tags", { kind, id, tags }),
  /** Adds and removes tags on many items at once; each keeps its other tags. */
  tagItems: (kind: ItemKind, ids: string[], add: string[], remove: string[]) =>
    invoke<ItemLabels[]>("tag_items", { kind, ids, add, remove }),
  /** Renames a tag everywhere; onto another tag's name it joins the two. */
  renameTag: (tagId: string, name: string) => invoke<TagInfo[]>("rename_tag", { tagId, name }),
  /** Takes the tag off every chat and note; they stay. */
  deleteTag: (tagId: string) => invoke<TagInfo[]>("delete_tag", { tagId }),
  /** Gives a tag one of the six colors, or none (v1.3.3). */
  setTagColor: (tagId: string, color: ItemColor | null) => invoke<TagInfo[]>("set_tag_color", { tagId, color }),
  /** Named groups of chats (v1.3.3). */
  chatGroups: () => invoke<ChatGroup[]>("chat_groups"),
  createChatGroup: (name: string) => invoke<ChatGroup>("create_chat_group", { name }),
  renameChatGroup: (groupId: string, name: string) => invoke<ChatGroup[]>("rename_chat_group", { groupId, name }),
  /** The chats stay, out of any group. */
  deleteChatGroup: (groupId: string) => invoke<ChatGroup[]>("delete_chat_group", { groupId }),
  /** Puts chats in a group, or out of their group with null. */
  setChatGroup: (ids: string[], groupId: string | null) => invoke<ItemLabels[]>("set_chat_group", { ids, groupId }),
  /** How a list was last sorted and filtered, as the JSON the UI saved (view state). */
  listView: (list: ListName) => invoke<string | null>("list_view", { list }),
  setListView: (list: ListName, state: string) => invoke<null>("set_list_view", { list, state }),
  /** Hides chats or notes from the lists (v1.3.4), or brings them back; nothing is deleted. */
  setArchived: (kind: ItemKind, ids: string[], archived: boolean) =>
    invoke<ItemLabels[]>("set_archived", { kind, ids, archived }),
  /** Saved filters for the chat and notes lists (v1.3.4). */
  smartLists: () => invoke<SmartList[]>("smart_lists"),
  createSmartList: (kind: ItemKind, name: string, filter: string) =>
    invoke<SmartList>("create_smart_list", { kind, name, filter }),
  deleteSmartList: (smartListId: string) => invoke<SmartList[]>("delete_smart_list", { smartListId }),
  /** Up to three tag ideas from the local model; nothing is tagged until accepted. Recorded. */
  suggestTags: (kind: ItemKind, id: string) => recorded(invoke<string[]>("suggest_tags", { kind, id })),
  /** Groups of near-identical notes, worked out on this PC (v1.3.5). */
  duplicateNotes: () => invoke<DuplicateGroup[]>("duplicate_notes"),
  /** What merging the others into the kept note would add; writes nothing. */
  previewMerge: (keepId: string, otherIds: string[]) =>
    invoke<MergeAddition[]>("preview_merge", { keepId, otherIds }),
  /** Adds what only the others say, takes their tags and moves them to the trash. */
  mergeNotes: (keepId: string, otherIds: string[]) =>
    recorded(invoke<MergedNotes>("merge_notes", { keepId, otherIds })),
  /** Puts chats in a note folder, or out of it with null (v1.3.5). */
  setChatFolder: (ids: string[], folderId: string | null) =>
    invoke<ItemLabels[]>("set_chat_folder", { ids, folderId }),
  /** Renames several items at once; resolves with the titles they had. */
  renameItems: (kind: ItemKind, titles: ItemTitle[]) =>
    recorded(invoke<ItemTitle[]>("rename_items", { kind, titles })),

  /** What links to the note and what it links to (v1.4.0). */
  noteLinks: (noteId: string) => invoke<NoteLinks>("note_links", { noteId }),
  /** Writes a summary of the chat into a new note with a local model (v1.4.2); null if stopped. */
  summarizeChat: (conversationId: string, onProgress: (progress: SummaryProgress) => void) => {
    const ch = new Channel<SummaryProgress>();
    ch.onmessage = onProgress;
    return recorded(invoke<Note | null>("summarize_chat", { conversationId, onProgress: ch }));
  },
  /** Opens the system's folder window and looks through the folder picked (v1.4.3); null if none. */
  chooseImportFolder: () => invoke<ImportPreview | null>("choose_import_folder"),
  /** Imports the folder picked last into a new notes folder. */
  importNotes: (onProgress: (progress: ImportProgress) => void) => {
    const ch = new Channel<ImportProgress>();
    ch.onmessage = onProgress;
    return recorded(invoke<ImportResult>("import_notes", { onProgress: ch }));
  },
  /** A chat or note as Markdown, to print or save as PDF. Sensitive: asks first. */
  printable: (kind: ItemKind, id: string) => recorded(invoke<Printable>("printable", { kind, id })),
  stopSummary: (conversationId: string) => invoke<boolean>("stop_summary", { conversationId }),
  /** Gives links to a renamed note its new title. */
  relinkNote: (noteId: string, oldTitle: string) =>
    recorded(invoke<Relinked>("relink_note", { noteId, oldTitle })),

  /** Keeps an image (Base64) with a note (v1.4.1); resolves with its address for the Markdown. */
  addNoteImage: (noteId: string, data: string) => recorded(invoke<string>("add_note_image", { noteId, data })),
  /** A kept image as a `data:` address. */
  noteImage: (imageId: string) => invoke<string>("note_image", { imageId }),

  folders: () => invoke<Folder[]>("folders"),
  createFolder: (parentId: string | null, name: string) =>
    recorded(invoke<Folder>("create_folder", { parentId, name })),
  renameFolder: (folderId: string, name: string) => recorded(invoke<Folder>("rename_folder", { folderId, name })),
  /** Moves a folder, with all it holds, into `parentId` (null: to the top). */
  moveFolder: (folderId: string, parentId: string | null) =>
    recorded(invoke<Folder>("move_folder", { folderId, parentId })),
  /** Only an empty folder can be deleted. Recorded in the audit log. */
  deleteFolder: (folderId: string) => recorded(invoke<null>("delete_folder", { folderId })),
  /** Notes not in the trash. */
  notes: () => invoke<NoteSummary[]>("notes"),
  trashedNotes: () => invoke<NoteSummary[]>("trashed_notes"),
  note: (noteId: string) => invoke<Note>("note", { noteId }),
  createNote: (folderId: string | null, title: string) => recorded(invoke<Note>("create_note", { folderId, title })),
  /** Rejects with `conflict` (writing nothing) if the note is no longer at `baseRevision`. */
  saveNote: (noteId: string, baseRevision: number, title: string, body: string) =>
    recorded(invoke<Note>("save_note", { noteId, baseRevision, title, body })),
  moveNote: (noteId: string, folderId: string | null) => recorded(invoke<Note>("move_note", { noteId, folderId })),
  /** Recoverable: the note can be restored from the trash. */
  trashNote: (noteId: string) => recorded(invoke<Note>("trash_note", { noteId })),
  restoreNote: (noteId: string) => recorded(invoke<Note>("restore_note", { noteId })),
  /** For good, from the trash only. Sensitive: rejects with `approval_required` unless a grant covers it. */
  deleteNote: (noteId: string) => recorded(invoke<null>("delete_note", { noteId })),
  /** Sensitive. Resolves with how many notes were deleted. */
  emptyTrash: () => recorded(invoke<number>("empty_trash")),
  noteHistory: (noteId: string) => invoke<NoteVersion[]>("note_history", { noteId }),
  noteVersion: (versionId: string) => invoke<NoteVersionText>("note_version", { versionId }),
  restoreNoteVersion: (noteId: string, versionId: string, baseRevision: number) =>
    recorded(invoke<Note>("restore_note_version", { noteId, versionId, baseRevision })),
  searchNotes: (query: string) => invoke<SearchHit[]>("search_notes", { query }),
  searchIndexStatus: () => invoke<SearchIndexStatus>("search_index_status"),
  rebuildSearchIndex: () => invoke<SearchIndexStatus>("rebuild_search_index"),
  /** Sensitive: rejects with `approval_required` unless a grant covers it. */
  exportNote: (noteId: string) => recorded(invoke<NotesExport>("export_note", { noteId })),
  /** Every note, or one folder and what is in it. Sensitive: rejects with `approval_required` unless a grant covers it. */
  exportNotes: (folderId: string | null) => recorded(invoke<NotesExport>("export_notes", { folderId })),

  /** Everything except provider keys, as one ZIP. Sensitive: rejects with `approval_required` unless a grant covers it. */
  exportAllData: () => recorded(invoke<DataExport>("export_all_data")),
  /** Checks the database, index, audit chain and Ollama now. */
  diagnostics: () => invoke<Diagnostics>("diagnostics"),
  /** The report and the log files as a ZIP. Sensitive. */
  saveDiagnostics: () => recorded(invoke<DataExport>("save_diagnostics")),
};

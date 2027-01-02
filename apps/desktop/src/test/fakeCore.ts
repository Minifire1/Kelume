/**
 * A fake Kelume core for UI tests: answers the Tauri commands from memory the
 * way crates/api does, including streamed replies over a channel.
 *
 * Errors are thrown as plain objects because that is how Tauri rejects a
 * command that returned `Err(ApiError)`.
 */
/* eslint-disable @typescript-eslint/only-throw-error */
import { version } from "../../package.json";
import { findLinks, renameLinks, resolveTarget, titleIndex } from "../notes/wikilinks";
import type { Channel } from "@tauri-apps/api/core";
import { mockIPC } from "@tauri-apps/api/mocks";

import type {
  ApiError,
  AppInfo,
  ApprovalAnswer,
  ApprovalRequest,
  AuditChain,
  AuditEntry,
  AuditFilter,
  ChatEvent,
  CloudConsent,
  ColorSet,
  CustomColors,
  Diagnostics,
  CloudStatus,
  Grant,
  Conversation,
  Folder,
  ImportPreview,
  ImportResult,
  ItemColor,
  ItemKind,
  ItemLabels,
  TagInfo,
  ChatGroup,
  ListName,
  SmartList,
  Message,
  MotionPreference,
  MessageAttachment,
  Note,
  OllamaStatus,
  ReplyLength,
  Behaviours,
  SoundPreferences,
  TextSize,
  ThemePreference,
  UpdateStatus,
  UsageEntry,
} from "../api/client";
import { emptyColorSet } from "../shell/colors";
import { compareVersions } from "../updates/releases";

export const INFO: AppInfo = {
  apiVersion: 28,
  appVersion: version,
  schemaVersion: 14,
  dataDir: "C:\\Users\\test\\AppData\\Local\\Kelume",
  logsDir: "C:\\Users\\test\\AppData\\Local\\Kelume\\logs",
  auditChain: { intact: true, rows: 0, problem: null, problemSeq: null, checkedAt: "2026-12-08T17:00:00.000Z" },
};

export function readyStatus(models: string[] = ["qwen3:8b", "llama3.2:3b"]): OllamaStatus {
  return {
    address: "http://127.0.0.1:11434",
    state: "ready",
    version: "0.13.0",
    models: models.map((name) => ({ name, sizeBytes: 5_200_000_000, parameterSize: "8.2B", quantization: "Q4_K_M" })),
    loadedModels: models.slice(0, 1),
    unloadTimes: [],
    message: null,
  };
}

export const UNREACHABLE: OllamaStatus = {
  address: "http://127.0.0.1:11434",
  state: "unreachable",
  version: null,
  models: [],
  loadedModels: [],
  unloadTimes: [],
  message: "Ollama is not running at http://127.0.0.1:11434. Start Ollama (it runs in the Windows tray).",
};

/** How the next reply behaves. */
export type ReplyScript =
  | { kind: "reply"; thinking?: string[]; content: string[] }
  /** Streams `content`, then waits until stopped (or `release()`d). */
  | { kind: "hold"; content: string[] }
  | { kind: "fail"; code: string; message: string; content?: string }
  /** Streams `content`, then ends at the length limit (cut off). */
  | { kind: "cutoff"; content: string[] };

/** What the model is asked when a cut-off reply is continued, as crates/chat writes it. */
export const CONTINUE_PROMPT =
  "Your last reply was cut off. Continue it exactly where it stopped, without repeating anything or starting over.";
/** The line before excerpts of other chats, as crates/chat writes it. */
export const CHATS_PREAMBLE =
  "The user asked Kelume to search their other chats for this message. These excerpts were found. Use them if they help, and say which chat you used.";
const SEARCH_STOP = new Set(["what", "about", "chat", "chats", "other", "said", "remember", "that", "this", "with", "were"]);
const INSTRUCTIONS: Record<ReplyLength, string | null> = {
  short:
    "Keep your replies short: a few sentences or a brief list. Write more only when the question cannot be answered well in less.",
  normal: null,
  long: "Give full, detailed replies, with explanations and examples where they help.",
};

interface Options {
  startupError?: ApiError;
  setThemeError?: ApiError;
  /** The folder the fake folder window "picks"; null as if it was closed. */
  importPreview?: ImportPreview | null;
  /** What importing it reports; its notes are added to the core. */
  importResult?: ImportResult;
  /** Keeps a chat summary running until it is stopped. */
  holdSummary?: boolean;
  /** Refuses `send_message` before anything is saved. */
  sendError?: ApiError;
  status?: OllamaStatus;
  defaultModel?: string | null;
  conversations?: { conversation: Conversation; messages: Message[] }[];
  /** The audit chain check reported at startup. */
  auditChain?: AuditChain;
  /** Standing grants that exist at startup. */
  grants?: Grant[];
  /** Cloud setup at startup: a saved key and a cap in cents. */
  cloud?: { keySaved?: boolean; capCents?: number; online?: boolean };
  /** Holds `set_conversation_model` until this settles, like a busy core. */
  modelChange?: Promise<void>;
  /** Notes and folders that exist at startup. */
  notes?: Note[];
  folders?: Folder[];
  /** Pins, color marks and tags that exist at startup (v1.3.0). */
  labels?: (Omit<ItemLabels, "group" | "archivedAt" | "folder"> & {
    group?: string | null;
    archivedAt?: string | null;
    folder?: string | null;
  })[];
  /** Saved filters at startup (v1.3.4). */
  smartLists?: SmartList[];
  /** What the local model answers to "suggest tags" (v1.3.4). */
  tagIdeas?: string[];
  /** Chat groups that exist at startup (v1.3.3). */
  groups?: { id: string; name: string }[];
  /** Tag colors at startup, by tag name in lower case (v1.3.3). */
  tagColors?: Record<string, ItemColor>;
  /** Saved list views at startup, by list (v1.3.3). */
  listViews?: Partial<Record<ListName, string>>;
  /** The chat that was open when Kelume last closed. */
  lastConversation?: string;
  /** Text size and zoom saved from an earlier run. */
  textSize?: TextSize;
  zoom?: number;
  /** False shows the welcome screen, as on a first start. Default true. */
  welcomeDone?: boolean;
  /** The latest release on the fake GitHub (default: the running version); null for none. */
  latestRelease?: string | null;
  /** Makes every GitHub request fail with this message. */
  updateError?: string;
  /** The automatic update check setting at startup. Default on. */
  updateCheck?: boolean;
  /** The version whose "What's new" was last closed (default: the running one, so it stays shut). */
  lastSeenVersion?: string | null;
}

/** A note as crates/api returns it. */
export function note(partial: Partial<Note> & Pick<Note, "title">): Note {
  const at = partial.updatedAt ?? now();
  return { id: nextId(), folderId: null, body: "", revision: 1, createdAt: at, updatedAt: at, trashedAt: null, ...partial };
}

export const TEST_KEY = "sk-ant-test-0123456789abcdef";
/** The fake's cost of every cloud reply, and its worst-case estimate. */
export const CLOUD_COST_NANO = 8_400_000;
export const CLOUD_WORST_NANO = 200_000_000;
const CLOUD_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", inputUsdPerMtok: 4, outputUsdPerMtok: 20 },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", inputUsdPerMtok: 2, outputUsdPerMtok: 10 },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", inputUsdPerMtok: 0.1, outputUsdPerMtok: 0.5 },
];

/** Choice labels as crates/api writes them. */
const ALWAYS_LABEL: Record<string, string> = {
  "conversation.delete": "Always allow deleting conversations",
  "data.export": "Always allow this export",
  "note.delete": "Always allow deleting notes",
};
const STANDING_LABEL: Record<string, string> = {
  "conversation.delete": "Delete conversations",
  "data.export": "Export data",
  "note.delete": "Delete notes",
};

let counter = 0;
const nextId = () => `id-${String(++counter).padStart(4, "0")}`;
const now = () => new Date().toISOString();

export function message(partial: Partial<Message> & Pick<Message, "conversationId" | "role" | "content">): Message {
  return {
    id: nextId(),
    thinking: null,
    model: partial.role === "assistant" ? "qwen3:8b" : null,
    provider: partial.role === "assistant" ? "ollama" : null,
    routeReason: null,
    usage: null,
    attachments: [],
    status: "complete",
    errorCode: null,
    errorMessage: null,
    evalCount: null,
    evalDurationMs: null,
    cutOff: false,
    createdAt: now(),
    ...partial,
  };
}

export function fakeCore(options: Options = {}) {
  let theme: ThemePreference = "system";
  let motion: MotionPreference = "system";
  let colors: CustomColors = { dark: emptyColorSet(), light: emptyColorSet() };
  let sound: SoundPreferences = { enabled: true, volume: 60 };
  let behaviours: Behaviours = { idleAnimation: true, soundVariation: true, replyNotice: true };
  let textSize: TextSize = options.textSize ?? "default";
  let zoom = options.zoom ?? 100;
  let lastConversation: string | null = options.lastConversation ?? null;
  let ollamaUrl = "http://127.0.0.1:11434";
  let defaultModel = options.defaultModel ?? null;
  let welcomeDone = options.welcomeDone ?? true;
  let replyLength: ReplyLength = "normal";
  let updateCheck = options.updateCheck ?? true;
  let closeToTray = false;
  let lastSeenVersion = options.lastSeenVersion === undefined ? INFO.appVersion : options.lastSeenVersion;
  let latestRelease = options.latestRelease === undefined ? INFO.appVersion : options.latestRelease;
  /** The last check, as crates/api keeps it in memory, and how many requests GitHub got. */
  let lastCheck: { at: string; latest: string | null; error: string | null } | null = null;
  let githubRequests = 0;
  /** What the model read for a message with notes attached, by message id. */
  const modelText = new Map<string, string>();
  let status = options.status ?? readyStatus();
  const conversations = new Map<string, Conversation>();
  const messages = new Map<string, Message[]>();
  for (const { conversation, messages: list } of options.conversations ?? []) {
    conversations.set(conversation.id, conversation);
    messages.set(conversation.id, list);
  }
  const scripts: ReplyScript[] = [];
  /** Titles `name_conversation` hands out, and each conversation's first title. */
  const titles: string[] = [];
  const firstTitles = new Map<string, string>();
  /** Conversations the user renamed: never titled automatically again. */
  const typedTitles = new Set<string>();
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  let trayChannel: Channel<string> | null = null;
  /** Release pages "opened in the browser" (null: all releases). */
  const openedPages: (string | null)[] = [];
  const held = new Map<string, () => void>();
  const heldSummaries = new Map<string, (stopped: boolean) => void>();

  // ---- Permissions and audit, as crates/security decides them ----
  let chain: AuditChain = options.auditChain ?? INFO.auditChain;
  const grants: Grant[] = [...(options.grants ?? [])];
  const pending = new Map<string, ApprovalRequest>();
  const once = new Set<string>();
  const audit: AuditEntry[] = [];
  const record = (action: string, resource: string, decision: "allow" | "deny" | "ask", reason: string) => {
    audit.push({
      seq: audit.length + 1,
      at: now(),
      subject: "user",
      action,
      resource,
      conversation: null,
      decision,
      reason,
      hash: `hash-${String(audit.length + 1)}`,
    });
  };
  /** Sensitive actions: allowed by a once-approval or a grant, otherwise asks. */
  const authorize = (action: string, resource: string, summary: string) => {
    const key = `${action}|${resource}`;
    if (once.delete(key)) {
      record(action, resource, "allow", "approved once");
      return;
    }
    const grant = grants.find((g) => g.action === action && (g.resource === "*" || g.resource === resource));
    if (grant) {
      record(action, resource, "allow", `grant ${grant.id}`);
      return;
    }
    const request: ApprovalRequest = {
      id: nextId(),
      subject: "user",
      action,
      resource,
      conversation: null,
      tier: "sensitive",
      summary,
      choices: [
        { scope: "once", label: "Allow once" },
        { scope: "always", label: ALWAYS_LABEL[action] ?? "Always allow" },
      ],
    };
    pending.set(request.id, request);
    throw {
      code: "approval_required",
      message: "This needs your approval first.",
      approval: request,
    } satisfies ApiError;
  };

  // ---- Cloud models, as crates/api decides them ----
  let keySaved = options.cloud?.keySaved ?? false;
  let capCents = options.cloud?.capCents ?? 0;
  const online = options.cloud?.online ?? true;
  let spentNano = 0;
  const usage: UsageEntry[] = [];
  /** Bodies the user allowed once, consumed by the next matching send. */
  const approvedBodies = new Set<string>();
  const sentBodies: string[] = [];
  const budget = () => ({
    capCents,
    spentNanoUsd: spentNano,
    reservedNanoUsd: 0,
    leftNanoUsd: Math.max(0, capCents * 1e7 - spentNano),
    monthStart: "2026-12-01T00:00:00.000Z",
    resetsAt: "2027-01-01T00:00:00.000Z",
  });
  const cloudStatus = (): CloudStatus => {
    const reason = !keySaved
      ? "Add an Anthropic API key in Settings to use Claude. Local models still work."
      : !online
        ? "This PC seems to be offline, so Claude cannot be reached. Local models still work."
        : capCents === 0
          ? "No monthly spending cap is set for cloud models, so nothing can be sent to Claude yet. Set a cap in Settings."
          : budget().leftNanoUsd === 0
            ? "This month's spending cap for cloud models is used up. Raise it in Settings, or use a local model."
            : null;
    return {
      provider: "anthropic",
      keySaved,
      online: keySaved ? online : null,
      available: reason === null,
      unavailableReason: reason,
      models: CLOUD_MODELS,
      escalationModel: "claude-opus-5-5",
      pricesAsOf: "2026-12-09",
      budget: budget(),
    };
  };
  /** The consent gate: refuses over the cap, else asks about these exact bytes once. */
  const consentGate = (
    conversation: Conversation | null,
    model: string,
    text: { text: string; titles: string[]; chats?: string[] } | null,
    exclude: string[],
    reason: string,
  ) => {
    const status = cloudStatus();
    if (!status.available) fail(capCents === 0 ? "spend_cap" : "cloud_unavailable", status.unavailableReason ?? "");
    if (CLOUD_WORST_NANO > budget().leftNanoUsd) {
      fail("spend_cap", `This request could cost up to $0.20, but only ${String(budget().leftNanoUsd / 1e9)} is left.`);
    }
    const history = (conversation ? (messages.get(conversation.id) ?? []) : []).filter((m) => m.content.trim());
    const turns = [
      ...history.map((m) => ({
        id: m.id,
        role: m.role,
        text: modelText.get(m.id) ?? m.content,
        attachments: m.attachments.filter((a) => a.kind === "note").map((a) => a.title),
        chats: m.attachments.filter((a) => a.kind === "chat").map((a) => a.title),
        included: !exclude.includes(m.id),
      })),
      ...(text === null
        ? []
        : [{ id: null, role: "user" as const, text: text.text, attachments: text.titles, chats: text.chats ?? [], included: true }]),
    ];
    const instruction = INSTRUCTIONS[replyLength];
    const body = JSON.stringify(
      {
        model,
        ...(instruction ? { system: instruction } : {}),
        messages: turns.filter((t) => t.included).map((t) => ({ role: t.role, content: t.text })),
      },
      null,
      2,
    );
    if (approvedBodies.delete(body)) {
      record("provider.send", "anthropic", "allow", "approved once");
      return body;
    }
    record("provider.send", "anthropic", "ask", "approval requested");
    const consent: CloudConsent = {
      provider: "anthropic",
      providerLabel: "Anthropic",
      model,
      modelLabel: CLOUD_MODELS.find((m) => m.id === model)?.label ?? model,
      endpoint: "https://api.anthropic.com/v1/messages",
      messages: turns,
      body,
      payloadHash: `hash-of-${String(body.length)}`,
      estimatedInputTokens: Math.ceil(body.length / 2),
      maxOutputTokens: { short: 8000, normal: 16000, long: 32000 }[replyLength],
      instruction,
      costLowNanoUsd: 1_000_000,
      costHighNanoUsd: CLOUD_WORST_NANO,
      budget: budget(),
      routeReason: reason,
      exclude,
    };
    const request: ApprovalRequest = {
      id: nextId(),
      subject: "user",
      action: "provider.send",
      resource: "anthropic",
      conversation: conversation?.id ?? null,
      tier: "critical",
      summary: "Send this conversation to Anthropic.",
      choices: [{ scope: "once", label: "Allow once" }],
      consent,
    };
    pending.set(request.id, request);
    throw { code: "approval_required", message: "This needs your approval first.", approval: request } satisfies ApiError;
  };

  // ---- Notes, as crates/api keeps them ----
  const notes = new Map<string, Note>((options.notes ?? []).map((n) => [n.id, { ...n }]));
  const folders = new Map<string, Folder>((options.folders ?? []).map((f) => [f.id, { ...f }]));
  const versions = new Map<string, { id: string; noteId: string; revision: number; title: string; body: string; savedAt: string }[]>();
  for (const n of notes.values()) {
    versions.set(n.id, [{ id: nextId(), noteId: n.id, revision: n.revision, title: n.title, body: n.body, savedAt: n.updatedAt }]);
  }
  const images = new Map<string, string>();
  const live = () => [...notes.values()].filter((n) => n.trashedAt === null);
  /** A conversation that exists and is not in the trash (v1.3.2). */
  const liveChat = (id: string) => {
    const c = conversations.get(id);
    return c !== undefined && c.trashedAt === undefined;
  };
  const chatTrash = () => [...conversations.values()].filter((c) => c.trashedAt !== undefined);
  const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${String(n)} ${many}`);
  const selection = (args: Record<string, unknown>) => {
    const ids = [...new Set(args.ids as string[])];
    if (ids.length === 0) fail("invalid_input", "Pick at least one item.");
    return ids;
  };
  const dropChat = (id: string) => {
    conversations.delete(id);
    messages.delete(id);
    labelMap.delete(`chat:${id}`);
  };
  const trashed = () => [...notes.values()].filter((n) => n.trashedAt !== null);
  const folderView = (f: Folder): Folder => ({
    ...f,
    notes: live().filter((n) => n.folderId === f.id).length,
    folders: [...folders.values()].filter((c) => c.parentId === f.id).length,
  });
  const summary = (n: Note) => ({
    id: n.id,
    folderId: n.folderId,
    title: n.title,
    revision: n.revision,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    trashedAt: n.trashedAt,
  });
  /** Writes a save the way the core does; every save here is its own version. */
  const writeNote = (id: string, base: number, title: string, body: string): Note => {
    const current = notes.get(id) ?? fail("not_found", "This note no longer exists.");
    if (current.revision !== base) {
      fail("conflict", `This note was changed somewhere else since you opened it (it is now at revision ${String(current.revision)}).`);
    }
    const next = { ...current, title: title.trim() || "Untitled", body, revision: current.revision + 1, updatedAt: now() };
    notes.set(id, next);
    versions.get(id)?.unshift({ id: nextId(), noteId: id, revision: next.revision, title: next.title, body, savedAt: next.updatedAt });
    return { ...next };
  };

  // ---- Pins, color marks and tags, as crates/api keeps them (v1.3.0) ----
  const labelMap = new Map<string, ItemLabels>(
    (options.labels ?? []).map((l) => [
      `${l.kind}:${l.id}`,
      { ...l, group: l.group ?? null, archivedAt: l.archivedAt ?? null, folder: l.folder ?? null },
    ]),
  );
  const itemExists = (kind: ItemKind, id: string) =>
    kind === "chat" ? liveChat(id) : notes.get(id)?.trashedAt === null;
  const labelsOf = (kind: ItemKind, id: string): ItemLabels =>
    labelMap.get(`${kind}:${id}`) ?? {
      kind,
      id,
      pinnedAt: null,
      color: null,
      tags: [],
      group: null,
      archivedAt: null,
      folder: null,
    };
  const storeLabels = (next: ItemLabels): ItemLabels => {
    if (
      next.pinnedAt === null &&
      next.color === null &&
      next.tags.length === 0 &&
      next.group === null &&
      next.archivedAt === null &&
      next.folder === null
    ) {
      labelMap.delete(`${next.kind}:${next.id}`);
    }
    else labelMap.set(`${next.kind}:${next.id}`, next);
    return next;
  };
  const labeled = (args: Record<string, unknown>) => {
    const kind = args.kind as ItemKind;
    const id = String(args.id);
    if (!itemExists(kind, id)) fail("not_found", "That item no longer exists.");
    return labelsOf(kind, id);
  };
  const tagName = (typed: string) => {
    const name = typed.trim().replace(/^#+/, "").split(/\s+/).filter(Boolean).join("-");
    if (!name) fail("invalid_input", "A tag needs a name.");
    if (name.length > 32) fail("invalid_input", "A tag can be at most 32 characters long.");
    if (!/^[\p{L}\p{N}_-]+$/u.test(name)) fail("invalid_input", "A tag can hold letters, digits, - and _ only.");
    return name;
  };
  // ---- Tag colors, chat groups and saved list views (v1.3.3) ----
  const tagColors = new Map<string, ItemColor>(Object.entries(options.tagColors ?? {}));
  const groups = new Map<string, { id: string; name: string }>((options.groups ?? []).map((g) => [g.id, { ...g }]));
  const listViews = new Map<string, string>(Object.entries(options.listViews ?? {}));
  let smartLists: SmartList[] = (options.smartLists ?? []).map((l) => ({ ...l }));
  const groupList = (): ChatGroup[] =>
    [...groups.values()]
      .map((g) => ({
        ...g,
        chats: [...labelMap.values()].filter((l) => l.kind === "chat" && l.group === g.id && liveChat(l.id)).length,
      }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const groupName = (typed: string, except?: string) => {
    const name = typed.trim().split(/\s+/).filter(Boolean).join(" ");
    if (!name) fail("invalid_input", "A group needs a name.");
    if (name.length > 60) fail("invalid_input", "A group name can be at most 60 characters long.");
    if ([...groups.values()].some((g) => g.id !== except && g.name.toLowerCase() === name.toLowerCase())) {
      fail("invalid_input", "There is already a group with that name.");
    }
    return name;
  };
  /** Tags in use, spelled as first typed, with how many items carry each. */
  const tagList = (): TagInfo[] => {
    const found = new Map<string, TagInfo>();
    for (const l of labelMap.values()) {
      if (!itemExists(l.kind, l.id) && !(l.kind === "note" && notes.has(l.id))) continue;
      for (const t of l.tags) {
        const key = t.toLowerCase();
        const entry = found.get(key) ?? { id: `tag-${key}`, name: t, chats: 0, notes: 0, color: tagColors.get(key) ?? null };
        if (l.kind === "chat") entry.chats += 1;
        else if (itemExists("note", l.id)) entry.notes += 1;
        found.set(key, entry);
      }
    }
    return [...found.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  };

  const prefs = () => ({
    theme,
    motion,
    colors,
    sound,
    behaviours,
    textSize,
    zoom,
    lastConversation: lastConversation !== null && liveChat(lastConversation) ? lastConversation : null,
    ollamaUrl,
    defaultModel,
    welcomeDone,
    replyLength,
    updateCheck,
    closeToTray,
    lastSeenVersion,
    showWhatsNew: welcomeDone && (lastSeenVersion === null || compareVersions(INFO.appVersion, lastSeenVersion) > 0),
  });
  const updateStatus = (): UpdateStatus => ({
    enabled: updateCheck,
    current: INFO.appVersion,
    checkedAt: lastCheck?.at ?? null,
    latest: lastCheck?.latest ?? null,
    publishedAt: lastCheck?.latest ? "2026-12-20T09:00:00.000Z" : null,
    available: lastCheck?.latest ? compareVersions(lastCheck.latest, INFO.appVersion) > 0 : false,
    error: lastCheck?.error ?? null,
  });
  /** The notes attached to a message, and what the model reads for it, as crates/chat writes it. */
  const attach = (ids: string[], text: string) => {
    const found = [...new Set(ids)].map((id) => {
      const n = notes.get(id) ?? fail("not_found", "This note no longer exists.");
      if (n.trashedAt !== null) fail("invalid_input", "This note is in the trash.");
      return n;
    });
    const composed = found.map((n) => `<note title="${n.title}">\n${n.body.trimEnd()}\n</note>\n\n`).join("") + text;
    return {
      attachments: found.map((n): MessageAttachment => ({ kind: "note", noteId: n.id, title: n.title, revision: n.revision, chars: n.body.length })),
      composed,
    };
  };
  /**
   * A small stand-in for crates/chat's search of other chats: conversations
   * other than `skip` with a finished message containing a word of four or
   * more letters from `text`, newest first, at most three.
   */
  const searchChats = (text: string, skip: string | null) => {
    const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !SEARCH_STOP.has(w));
    const found = [...conversations.values()]
      .filter((c) => c.id !== skip)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .flatMap((c) => {
        const hit = (messages.get(c.id) ?? []).find((m) => m.status === "complete" && words.some((w) => m.content.toLowerCase().includes(w)));
        return hit ? [{ conversation: c, body: `From today.\n\n${hit.content}` }] : [];
      })
      .slice(0, 3);
    return found.map(({ conversation, body }): { attachment: MessageAttachment; block: string } => ({
      attachment: { kind: "chat", noteId: conversation.id, title: conversation.title, revision: 0, chars: body.length },
      block: `<chat title="${conversation.title}">\n${body}\n</chat>\n\n`,
    }));
  };
  const fail = (code: ApiError["code"], msg: string): never => {
    throw { code, message: msg } satisfies ApiError;
  };

  async function reply(
    conversation: Conversation,
    user: Message | null,
    onEvent: Channel<ChatEvent>,
    model: string,
    route: { provider: "ollama" | "anthropic"; reason: string; body?: string | undefined } = {
      provider: "ollama",
      reason: `Local: ${model}, chosen for this conversation`,
    },
    /** A cut-off reply to continue: new text is added to it. */
    extend: Message | null = null,
  ) {
    const emit = (event: ChatEvent) => {
      onEvent.onmessage(event);
    };
    const list = messages.get(conversation.id) ?? [];
    const earlier = extend?.content ?? "";
    const draft = extend
      ? { ...extend, status: "streaming" as const, cutOff: false, routeReason: route.reason }
      : message({
          conversationId: conversation.id,
          role: "assistant",
          content: "",
          model,
          provider: route.provider,
          routeReason: route.reason,
          status: "streaming",
        });
    if (extend) list[list.length - 1] = draft;
    else list.push(draft);
    messages.set(conversation.id, list);
    conversation.updatedAt = now();
    emit({ kind: "started", conversation: { ...conversation }, user, reply: { ...draft } });

    const script = scripts.shift() ?? { kind: "reply", content: ["Hello ", "from the fake core."] };
    let final: Message;
    if (script.kind === "fail") {
      if (script.content) emit({ kind: "content", text: script.content });
      final = {
        ...draft,
        content: script.content ?? "",
        status: "failed",
        errorCode: script.code,
        errorMessage: script.message,
      };
    } else {
      for (const t of script.kind === "reply" ? (script.thinking ?? []) : []) emit({ kind: "thinking", text: t });
      for (const c of script.content) emit({ kind: "content", text: c });
      const thinking = script.kind === "reply" && script.thinking ? script.thinking.join("") : null;
      if (script.kind === "hold") {
        await new Promise<void>((resolve) => held.set(conversation.id, resolve));
        held.delete(conversation.id);
        final = { ...draft, content: earlier + script.content.join(""), status: "stopped" };
      } else {
        final = {
          ...draft,
          content: earlier + script.content.join(""),
          thinking,
          status: "complete",
          evalCount: 42,
          evalDurationMs: 1000,
          cutOff: script.kind === "cutoff",
        };
      }
    }
    if (route.provider === "anthropic" && route.body !== undefined && final.status !== "failed") {
      sentBodies.push(route.body);
      spentNano += CLOUD_COST_NANO;
      final.usage = { inputTokens: 1200, outputTokens: 300, costNanoUsd: CLOUD_COST_NANO, estimated: false };
      usage.unshift({
        id: nextId(),
        at: now(),
        model,
        conversationId: conversation.id,
        inputTokens: 1200,
        outputTokens: 300,
        costNanoUsd: CLOUD_COST_NANO,
        estimated: false,
      });
    }
    list[list.length - 1] = final;
    return final;
  }

  const diagnostics = (): Diagnostics => {
    const counts = {
      conversations: conversations.size,
      messages: [...messages.values()].flat().length,
      notes: live().length,
      trashedNotes: trashed().length,
      noteVersions: [...versions.values()].flat().length,
      folders: folders.size,
      auditRows: audit.length,
      grants: grants.length,
      cloudRequests: usage.length,
    };
    return {
      appVersion: INFO.appVersion,
      apiVersion: INFO.apiVersion,
      schemaVersion: INFO.schemaVersion,
      platform: "windows x86_64",
      dataDir: INFO.dataDir,
      logsDir: INFO.logsDir,
      databaseBytes: 2_400_000,
      indexBytes: 180_000,
      logsBytes: 52_000,
      logFiles: 2,
      counts,
      databaseOk: true,
      databaseProblems: [],
      searchIndex: { notes: counts.notes, indexed: counts.notes, inStep: true },
      auditChain: chain,
      ollama: status,
      cloudKeySaved: keySaved,
      cloudCapCents: capCents,
      checkedAt: now(),
      report: `Kelume diagnostic report\nVersion:        ${INFO.appVersion}\nConversations:  ${String(counts.conversations)}\n`,
    };
  };

  mockIPC(async (cmd, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    if (options.startupError) throw options.startupError;
    switch (cmd) {
      case "app_info":
        return { ...INFO, auditChain: chain };
      case "preferences":
        return prefs();
      case "set_theme":
        if (options.setThemeError) throw options.setThemeError;
        theme = args.theme as ThemePreference;
        record("settings.write", "ui.theme", "allow", "ordinary");
        return prefs();
      case "set_motion":
        motion = args.motion as MotionPreference;
        record("settings.write", "ui.motion", "allow", "ordinary");
        return prefs();
      case "set_colors": {
        const next = args.colors as CustomColors;
        for (const set of [next.dark, next.light]) {
          for (const value of Object.values(set)) {
            if (value !== null && !/^#[0-9a-fA-F]{6}$/.test(value)) fail("invalid_input", `"${value}" is not a colour like #ff8c4d.`);
          }
        }
        const lower = (set: ColorSet) =>
          Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v === null ? null : v.toLowerCase()])) as ColorSet;
        colors = { dark: lower(next.dark), light: lower(next.light) };
        record("settings.write", "ui.colors", "allow", "ordinary");
        return prefs();
      }
      case "set_sound": {
        const next = args.sound as SoundPreferences;
        if (!Number.isInteger(next.volume) || next.volume < 0 || next.volume > 100) {
          fail("invalid_input", "The volume must be between 0 and 100.");
        }
        sound = { ...next };
        record("settings.write", "ui.sound", "allow", "ordinary");
        return prefs();
      }
      case "set_behaviours": {
        behaviours = { ...(args.behaviours as Behaviours) };
        record("settings.write", "ui.behaviours", "allow", "ordinary");
        return prefs();
      }
      case "set_text_size": {
        const size = args.size as TextSize;
        if (!["small", "default", "large", "larger"].includes(size)) fail("invalid_input", "Unknown text size.");
        textSize = size;
        record("settings.write", "ui.text_size", "allow", "ordinary");
        return prefs();
      }
      case "set_zoom": {
        const next = Number(args.zoom);
        if (!Number.isInteger(next) || next < 50 || next > 200) fail("invalid_input", "Zoom must be between 50% and 200%.");
        zoom = next;
        return zoom;
      }
      case "set_last_conversation": {
        const id = args.conversationId as string | null;
        if (id !== null && !liveChat(id)) fail("not_found", "That conversation no longer exists.");
        lastConversation = id;
        return null;
      }
      case "set_ollama_url": {
        const url = String(args.url);
        if (!/^(https?:\/\/)?(127\.|localhost|\[::1\])/.test(url)) {
          fail("not_local", `${url} is not on this PC.`);
        }
        ollamaUrl = url.includes("://") ? url : `http://${url}`;
        record("settings.write", "ollama.url", "allow", "ordinary");
        return prefs();
      }
      case "ollama_status":
        return status;
      case "load_model": {
        const model = String(args.model);
        if (status.state !== "ready") fail("ollama", status.message ?? "Ollama is not running.");
        if (!status.models.some((m) => m.name === model)) fail("not_found", `Ollama has no model called ${model}.`);
        if (!status.loadedModels.includes(model)) status = { ...status, loadedModels: [...status.loadedModels, model] };
        return null;
      }
      case "unload_model": {
        const model = String(args.model);
        if (status.state !== "ready") fail("ollama", status.message ?? "Ollama is not running.");
        if (!status.models.some((m) => m.name === model)) fail("not_found", `Ollama has no model called ${model}.`);
        status = { ...status, loadedModels: status.loadedModels.filter((name) => name !== model) };
        return null;
      }
      case "set_close_to_tray":
        closeToTray = Boolean(args.enabled);
        record("settings.write", "window.close_to_tray", "allow", "ordinary");
        return prefs();
      case "finish_welcome":
        if (!welcomeDone) record("settings.write", "app.welcome_done", "allow", "ordinary");
        welcomeDone = true;
        if (lastSeenVersion !== INFO.appVersion) record("settings.write", "app.last_seen_version", "allow", "ordinary");
        lastSeenVersion = INFO.appVersion;
        return prefs();
      case "set_update_check":
        updateCheck = Boolean(args.enabled);
        record("settings.write", "updates.check", "allow", "ordinary");
        return prefs();
      case "check_for_update": {
        // Sends nothing while off, and reuses a good answer, unless forced.
        if (!args.force && (!updateCheck || (lastCheck && !lastCheck.error))) return updateStatus();
        githubRequests += 1;
        lastCheck = options.updateError
          ? { at: now(), latest: null, error: options.updateError }
          : { at: now(), latest: latestRelease, error: null };
        return updateStatus();
      }
      case "open_release_page": {
        const version = args.version as string | null;
        if (version !== null && !/^\d+\.\d+\.\d+$/.test(version)) fail("invalid_input", `"${version}" is not a version.`);
        openedPages.push(version);
        return null;
      }
      case "watch_tray":
        trayChannel = args.onAction as Channel<string>;
        return null;
      case "finish_whats_new":
        if (lastSeenVersion !== INFO.appVersion) record("settings.write", "app.last_seen_version", "allow", "ordinary");
        lastSeenVersion = INFO.appVersion;
        return prefs();
      case "save_reply_as_note": {
        const found =
          [...messages.values()].flat().find((m) => m.id === args.messageId) ?? fail("not_found", "This conversation no longer exists.");
        if (found.role !== "assistant" || !found.content.trim()) fail("invalid_input", "Only a finished reply with text can be saved as a note.");
        const conversation = conversations.get(found.conversationId);
        const created = note({ title: conversation?.title ?? "Reply", body: found.content, folderId: (args.folderId as string | null) ?? null });
        notes.set(created.id, created);
        versions.set(created.id, [{ id: nextId(), noteId: created.id, revision: 1, title: created.title, body: created.body, savedAt: created.updatedAt }]);
        record("note.write", "notes", "allow", "ordinary");
        return { ...created };
      }
      case "export_all_data":
        authorize(
          "data.export",
          "all",
          "Save a copy of everything in Kelume as a ZIP file in Kelume's data folder. Provider keys are not included.",
        );
        return { path: `${INFO.dataDir}\\exports\\kelume-export-2026-12-10.zip`, bytes: 48_213, files: 7 };
      case "diagnostics":
        return diagnostics();
      case "save_diagnostics":
        authorize("data.export", "diagnostics", "Save a diagnostic report and Kelume's log files as a ZIP file.");
        return { path: `${INFO.dataDir}\\exports\\diagnostics-2026-12-10.zip`, bytes: 9_120, files: 2 };
      case "conversations": {
        const q = String(args.query).trim().toLowerCase();
        return [...conversations.values()]
          .filter((c) => c.trashedAt === undefined && (!q || c.title.toLowerCase().includes(q)))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      }
      case "reply_times": {
        const since = String(args.since);
        const times: { at: string; cloud: boolean }[] = [];
        for (const list of messages.values()) {
          for (const m of list) {
            if (m.role === "assistant" && (m.status === "complete" || m.status === "stopped") && m.createdAt >= since) {
              times.push({ at: m.createdAt, cloud: m.provider === "anthropic" });
            }
          }
        }
        return times.sort((a, b) => a.at.localeCompare(b.at));
      }
      case "messages": {
        const list = messages.get(String(args.conversationId));
        return list ? list.map((m) => ({ ...m })) : fail("not_found", "This conversation no longer exists.");
      }
      case "send_message": {
        if (options.sendError) throw options.sendError;
        const text = String(args.text);
        const model = String(args.model);
        const provider = args.provider === "anthropic" ? "anthropic" : "ollama";
        const exclude = (args.exclude as string[] | undefined) ?? [];
        if (!text.trim()) fail("invalid_input", "Write a message first.");
        const existing = args.conversationId === null ? null : (conversations.get(args.conversationId as string) ?? fail("not_found", "Gone."));
        if (existing && held.has(existing.id)) fail("busy", "A reply is still being written in this conversation.");
        const reason =
          provider === "anthropic"
            ? `Cloud: ${model}, chosen for this conversation, approved by you`
            : existing
              ? `Local: ${model}, chosen for this conversation`
              : `Local: ${model}, picked for this new conversation`;
        const attached = attach((args.notes as string[] | undefined) ?? [], text);
        if (args.searchChats === true) {
          const found = searchChats(text, existing?.id ?? null);
          if (found.length === 0) {
            fail(
              "invalid_input",
              "None of your other chats match this message, so nothing was sent. Reword it, or turn off Search my chats to send it as it is.",
            );
          }
          const notesPart = attached.composed.slice(0, attached.composed.length - text.length);
          attached.composed = `${notesPart}${CHATS_PREAMBLE}\n\n${found.map((f) => f.block).join("")}${text}`;
          attached.attachments.push(...found.map((f) => f.attachment));
        }
        const body =
          provider === "anthropic"
            ? consentGate(
                existing,
                model,
                {
                  text: attached.composed,
                  titles: attached.attachments.filter((a) => a.kind === "note").map((a) => a.title),
                  chats: attached.attachments.filter((a) => a.kind === "chat").map((a) => a.title),
                },
                exclude,
                reason,
              )
            : undefined;
        let conversation: Conversation;
        if (existing === null) {
          conversation = {
            id: nextId(),
            title: (text.split("\n")[0] ?? text).trim(),
            provider,
            model,
            createdAt: now(),
            updatedAt: now(),
          };
          conversations.set(conversation.id, conversation);
          firstTitles.set(conversation.id, conversation.title);
          messages.set(conversation.id, []);
        } else {
          conversation = existing;
          conversation.model = model;
          conversation.provider = provider;
        }
        if (provider === "ollama") {
          record("provider.send", "ollama", "allow", "ordinary");
          defaultModel = model;
        }
        const user = message({ conversationId: conversation.id, role: "user", content: text, attachments: attached.attachments });
        if (attached.attachments.length > 0) {
          modelText.set(user.id, attached.composed);
          for (const a of attached.attachments) record(a.kind === "chat" ? "chat.share" : "note.share", a.noteId, "allow", "ordinary");
        }
        messages.get(conversation.id)?.push(user);
        return reply(conversation, user, args.onEvent as Channel<ChatEvent>, model, { provider, reason, body });
      }
      case "retry_reply": {
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        const last = messages.get(conversation.id)?.at(-1);
        if (last?.role !== "assistant" || last.status === "streaming") {
          fail("invalid_input", "There is no finished reply at the end of this conversation to write again.");
        }
        const provider = (args.provider as string | null) ?? conversation.provider;
        const model = (args.model as string | null) ?? conversation.model ?? "qwen3:8b";
        if (provider === "anthropic") {
          const escalation = provider !== conversation.provider;
          const reason = `Cloud: ${model}, ${escalation ? "proposed after the local reply failed" : "chosen for this conversation"}, approved by you`;
          const list = messages.get(conversation.id) ?? [];
          const failed = list.pop();
          let body: string;
          try {
            body = consentGate(conversation, model, null, (args.exclude as string[] | undefined) ?? [], reason);
          } finally {
            if (failed) list.push(failed);
          }
          list.pop();
          return reply(conversation, null, args.onEvent as Channel<ChatEvent>, model, { provider: "anthropic", reason, body });
        }
        messages.get(conversation.id)?.pop();
        return reply(conversation, null, args.onEvent as Channel<ChatEvent>, model);
      }
      case "edit_message": {
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        if (held.has(conversation.id)) fail("busy", "A reply is still being written in this conversation.");
        const text = String(args.text);
        if (!text.trim()) fail("invalid_input", "Write a message first.");
        const list = messages.get(conversation.id) ?? [];
        const index = list.findIndex((m) => m.id === args.messageId && m.role === "user");
        if (index < 0) fail("invalid_input", "Only your own messages in this conversation can be edited and sent again.");
        const original = list[index] as Message;
        const model = conversation.model ?? "qwen3:8b";
        let body: string | undefined;
        if (conversation.provider === "anthropic") {
          const kept = list.slice(0, index);
          const removed = list.splice(index);
          try {
            body = consentGate(conversation, model, { text, titles: original.attachments.map((a) => a.title) }, (args.exclude as string[] | undefined) ?? [], `Cloud: ${model}, chosen for this conversation, approved by you`);
          } finally {
            list.splice(0, list.length, ...kept, ...removed);
          }
        } else {
          record("provider.send", "ollama", "allow", "ordinary");
        }
        list.splice(index);
        const user = message({ conversationId: conversation.id, role: "user", content: text, attachments: original.attachments });
        list.push(user);
        return conversation.provider === "anthropic"
          ? reply(conversation, user, args.onEvent as Channel<ChatEvent>, model, {
              provider: "anthropic",
              reason: `Cloud: ${model}, chosen for this conversation, approved by you`,
              body,
            })
          : reply(conversation, user, args.onEvent as Channel<ChatEvent>, model);
      }
      case "continue_reply": {
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        const last = messages.get(conversation.id)?.at(-1);
        if (last?.role !== "assistant" || last.status !== "complete" || !last.cutOff) {
          fail("invalid_input", "Only a reply that was cut off at the length limit can be continued.");
        }
        const model = conversation.model ?? "qwen3:8b";
        if (conversation.provider === "anthropic") {
          const reason = `Cloud: ${model}, chosen for this conversation, approved by you`;
          const body = consentGate(conversation, model, { text: CONTINUE_PROMPT, titles: [] }, (args.exclude as string[] | undefined) ?? [], reason);
          return reply(conversation, null, args.onEvent as Channel<ChatEvent>, model, { provider: "anthropic", reason, body }, last);
        }
        record("provider.send", "ollama", "allow", "ordinary");
        return reply(conversation, null, args.onEvent as Channel<ChatEvent>, model, undefined, last);
      }
      case "set_reply_length":
        replyLength = args.length as ReplyLength;
        record("settings.write", "chat.reply_length", "allow", "ordinary");
        return prefs();
      case "summarize_chat": {
        const id = String(args.conversationId);
        const conversation = conversations.get(id) ?? fail("not_found", "This conversation no longer exists.");
        if (defaultModel === null && conversation.provider !== "ollama")
          fail("invalid_input", "Summaries are written by a local model. Use one in a chat first, then try again.");
        record("provider.send", "ollama", "allow", "ordinary");
        const progress = args.onProgress as Channel<{ done: number; total: number }>;
        progress.onmessage({ done: 0, total: 1 });
        const finish = () => {
          const created = note({ title: `Summary: ${conversation.title}`, body: "What it was about." });
          notes.set(created.id, created);
          versions.set(created.id, [{ id: nextId(), noteId: created.id, revision: 1, title: created.title, body: created.body, savedAt: created.updatedAt }]);
          record("note.write", "notes", "allow", "ordinary");
          return { ...created };
        };
        if (!options.holdSummary) return finish();
        return new Promise((resolve) => {
          heldSummaries.set(id, (stopped) => {
            heldSummaries.delete(id);
            resolve(stopped ? null : finish());
          });
        });
      }
      case "choose_import_folder":
        return options.importPreview ?? null;
      case "import_notes": {
        const result = options.importResult ?? fail("invalid_input", "Pick a folder to import first.");
        const progress = args.onProgress as Channel<{ done: number; total: number }>;
        progress.onmessage({ done: 0, total: result.notes });
        const folder: Folder = { id: result.folderId, parentId: null, name: result.folder, createdAt: "2026-12-09T09:00:00Z", notes: result.notes, folders: 0 };
        folders.set(folder.id, folder);
        for (let i = 0; i < result.notes; i++) {
          const created = note({ title: `Imported ${String(i + 1)}`, folderId: folder.id });
          notes.set(created.id, created);
        }
        record("note.write", "notes", "allow", "ordinary");
        return { ...result };
      }
      case "printable": {
        const id = String(args.id);
        if (args.kind === "note") {
          const found = notes.get(id) ?? fail("not_found", "This note no longer exists.");
          authorize("data.export", "notes", `Print the note “${found.title}”, or save it as a PDF where you choose.`);
          return { title: found.title, body: found.body };
        }
        const chat = conversations.get(id) ?? fail("not_found", "This conversation no longer exists.");
        authorize("data.export", "conversations", `Print the chat “${chat.title}”, or save it as a PDF where you choose.`);
        const body = (messages.get(id) ?? []).map((m) => `**${m.role === "user" ? "You" : (m.model ?? "Model")}**\n\n${m.content}`).join("\n\n---\n\n");
        return { title: chat.title, body };
      }
      case "stop_summary": {
        const release = heldSummaries.get(String(args.conversationId));
        release?.(true);
        return release !== undefined;
      }
      case "stop_reply": {
        const release = held.get(String(args.conversationId));
        release?.();
        return release !== undefined;
      }
      case "name_conversation": {
        // Like the core: never a title the user typed. (The core also decides
        // when to ask; here a queued title is the model's answer.)
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        if (typedTitles.has(conversation.id)) return null;
        const title = titles.shift();
        if (!title || title === conversation.title) return null;
        conversation.title = title;
        return { ...conversation };
      }
      case "rename_conversation": {
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        const title = String(args.title).trim();
        if (!title) fail("invalid_input", "A title needs at least one character and at most 200.");
        conversation.title = title;
        typedTitles.add(conversation.id);
        return { ...conversation };
      }
      case "set_conversation_model": {
        await options.modelChange;
        const conversation = conversations.get(String(args.conversationId)) ?? fail("not_found", "Gone.");
        conversation.model = String(args.model);
        conversation.provider = String(args.provider);
        if (conversation.provider === "ollama") defaultModel = conversation.model;
        return { ...conversation };
      }
      case "delete_conversation": {
        const id = String(args.conversationId);
        const conversation = conversations.get(id) ?? fail("not_found", "Gone.");
        if (conversation.trashedAt === undefined) fail("invalid_input", "Move the conversation to the trash first.");
        authorize(
          "conversation.delete",
          id,
          `Delete the conversation “${conversation.title}” and all its messages for good. This cannot be undone.`,
        );
        dropChat(id);
        return null;
      }
      case "trashed_conversations":
        return chatTrash()
          .map((c) => ({ ...c }))
          .sort((a, b) => (b.trashedAt ?? "").localeCompare(a.trashedAt ?? ""));
      case "trash_retention":
        return { days: 30, countsFrom: "2026-12-01T00:00:00.000Z" };
      case "empty_chat_trash": {
        const gone = chatTrash();
        if (gone.length === 0) return 0;
        authorize("conversation.delete", "trash", `Delete the ${plural(gone.length, "conversation", "conversations")} in the trash and all their messages for good. This cannot be undone.`);
        for (const c of gone) dropChat(c.id);
        return gone.length;
      }
      case "trash_items":
      case "restore_items": {
        const putIn = cmd === "trash_items";
        let changed = 0;
        for (const id of selection(args)) {
          if (args.kind === "chat") {
            const c = conversations.get(id) ?? fail("not_found", "This conversation no longer exists.");
            if ((c.trashedAt !== undefined) === putIn) continue;
            if (putIn) c.trashedAt = now();
            else delete c.trashedAt;
            record("conversation.trash", id, "allow", "ordinary");
          } else {
            const n = notes.get(id) ?? fail("not_found", "This note no longer exists.");
            if ((n.trashedAt !== null) === putIn) continue;
            if (putIn) n.trashedAt = now();
            else {
              if (n.folderId !== null && !folders.has(n.folderId)) n.folderId = null;
              n.trashedAt = null;
            }
            record("note.write", id, "allow", "ordinary");
          }
          changed += 1;
        }
        return changed;
      }
      case "delete_items": {
        const ids = selection(args);
        const chat = args.kind === "chat";
        for (const id of ids) {
          const inTrash = chat ? conversations.get(id)?.trashedAt !== undefined && conversations.has(id) : (notes.get(id)?.trashedAt ?? null) !== null;
          if (!inTrash) fail("invalid_input", "Only items in the trash can be deleted for good. Move them to the trash first.");
        }
        authorize(
          chat ? "conversation.delete" : "note.delete",
          "selection",
          `Delete ${chat ? plural(ids.length, "conversation", "conversations") : plural(ids.length, "note", "notes")} from the trash for good. This cannot be undone.`,
        );
        for (const id of ids) {
          if (chat) dropChat(id);
          else {
            notes.delete(id);
            versions.delete(id);
          }
        }
        return ids.length;
      }
      case "export_items": {
        const ids = selection(args);
        const chat = args.kind === "chat";
        for (const id of ids) {
          if (!itemExists(args.kind as ItemKind, id)) fail("invalid_input", "This item is in the trash. Restore it first.");
        }
        const what = chat ? plural(ids.length, "conversation", "conversations") : plural(ids.length, "note", "notes");
        authorize("data.export", chat ? "conversations" : "notes", `Save ${what} as Markdown files in a new folder in Kelume's data folder.`);
        return { path: `${INFO.dataDir}\\exports\\${chat ? "chats" : "notes"}-2026-12-21`, items: ids.length };
      }
      case "answer_approval": {
        const request =
          pending.get(String(args.requestId)) ?? fail("not_found", "This approval request is no longer open.");
        pending.delete(request.id);
        const answer = args.answer as ApprovalAnswer;
        if (answer.decision === "deny") {
          record(request.action, request.resource, "deny", "denied by user");
          return null;
        }
        if (answer.decision === "edit") {
          record(request.action, request.resource, "deny", "changed before sending");
          return null;
        }
        if (request.consent) {
          approvedBodies.add(request.consent.body);
          return null;
        }
        if (!request.choices.some((c) => c.scope === answer.scope)) {
          record(request.action, request.resource, "deny", `refused scope ${answer.scope}`);
          fail("invalid_input", "That choice is not available for this request.");
        }
        if (answer.scope === "once") {
          once.add(`${request.action}|${request.resource}`);
          return null;
        }
        const grant: Grant = {
          id: nextId(),
          subject: "user",
          action: request.action,
          label: STANDING_LABEL[request.action] ?? request.action,
          resource:
            request.action === "conversation.delete" || request.action === "note.delete" ? "*" : request.resource,
          scope: answer.scope,
          conversation: null,
          createdAt: now(),
          expiresAt: null,
        };
        grants.unshift(grant);
        record("permission.grant", `${grant.action} ${grant.resource}`, "allow", `always grant ${grant.id}`);
        return grant;
      }
      case "grants":
        return grants.map((g) => ({ ...g }));
      case "revoke_grant": {
        const index = grants.findIndex((g) => g.id === args.grantId);
        if (index < 0) fail("not_found", "There is no active permission with that id.");
        const [grant] = grants.splice(index, 1);
        record("permission.revoke", String(args.grantId), "allow", "ordinary");
        return grant;
      }
      case "audit_log": {
        const filter = args.filter as AuditFilter;
        const matching = audit
          .filter(
            (e) =>
              (!filter.action || e.action === filter.action) && (!filter.decision || e.decision === filter.decision),
          )
          .filter((e) => filter.beforeSeq === null || e.seq < filter.beforeSeq)
          .reverse();
        return {
          entries: matching.slice(0, 200),
          more: matching.length > 200,
          actions: [...new Set(audit.map((e) => e.action))].sort(),
        };
      }
      case "verify_audit_log":
        chain = { ...chain, rows: audit.length, checkedAt: now() };
        return chain;
      case "export_audit_log":
        authorize("data.export", "audit_log", "Save the whole audit log as a CSV file in Kelume's data folder.");
        return { path: `${INFO.dataDir}\\exports\\audit-log.csv`, rows: audit.length };
      case "cloud_status":
        return cloudStatus();
      case "save_anthropic_key": {
        const key = String(args.key).trim();
        if (!key.startsWith("sk-ant-") || key.length < 20) {
          fail("invalid_input", "That does not look like an Anthropic API key. Keys start with sk-ant- and contain no spaces.");
        }
        keySaved = true;
        record("credential.write", "anthropic", "allow", "ordinary");
        return cloudStatus();
      }
      case "check_anthropic_key":
        record("provider.check", "anthropic", "allow", "ordinary");
        return keySaved
          ? { ok: true, errorCode: null, message: "Anthropic accepted the key." }
          : { ok: false, errorCode: "no_key", message: "No key saved." };
      case "remove_anthropic_key":
        keySaved = false;
        record("credential.write", "anthropic", "allow", "ordinary");
        return cloudStatus();
      case "set_spend_cap": {
        const cents = Number(args.cents);
        if (cents > capCents) {
          const key = `spend_cap.raise|cloud.monthly_cap|${String(cents)}`;
          if (!once.delete(key)) {
            const request: ApprovalRequest = {
              id: nextId(),
              subject: "user",
              action: "spend_cap.raise",
              resource: `cloud.monthly_cap|${String(cents)}`,
              conversation: null,
              tier: "critical",
              summary: `Raise the monthly spending cap for cloud models from $${(capCents / 100).toFixed(2)} to $${(cents / 100).toFixed(2)}.`,
              choices: [{ scope: "once", label: "Allow once" }],
            };
            pending.set(request.id, request);
            record("spend_cap.raise", "cloud.monthly_cap", "ask", "approval requested");
            throw { code: "approval_required", message: "This needs your approval first.", approval: request } satisfies ApiError;
          }
          record("spend_cap.raise", "cloud.monthly_cap", "allow", "approved once");
        } else {
          record("settings.write", "cloud.monthly_cap_cents", "allow", "ordinary");
        }
        capCents = cents;
        return cloudStatus();
      }
      case "cloud_usage":
        return { budget: budget(), requestsThisMonth: usage.length, recent: usage.map((u) => ({ ...u })) };

      case "folders":
        return [...folders.values()].map(folderView).sort((a, b) => a.name.localeCompare(b.name));
      case "create_folder": {
        const name = String(args.name).trim();
        const parentId = (args.parentId as string | null | undefined) ?? null;
        if ([...folders.values()].some((f) => f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase())) {
          fail("invalid_input", "There is already a folder with that name here.");
        }
        const folder: Folder = { id: nextId(), parentId, name, createdAt: now(), notes: 0, folders: 0 };
        folders.set(folder.id, folder);
        return folderView(folder);
      }
      case "rename_folder": {
        const folder = folders.get(String(args.folderId)) ?? fail("not_found", "This folder no longer exists.");
        folder.name = String(args.name).trim();
        return folderView(folder);
      }
      case "move_folder": {
        const folder = folders.get(String(args.folderId)) ?? fail("not_found", "This folder no longer exists.");
        const parentId = (args.parentId as string | null) ?? null;
        for (let at = parentId; at !== null; at = folders.get(at)?.parentId ?? null) {
          if (!folders.has(at)) fail("not_found", "This folder no longer exists.");
          if (at === folder.id) fail("invalid_input", "A folder cannot be moved into itself or into a folder inside it.");
        }
        if ([...folders.values()].some((f) => f.id !== folder.id && f.parentId === parentId && f.name.toLowerCase() === folder.name.toLowerCase())) {
          fail("invalid_input", "There is already a folder with that name here.");
        }
        folder.parentId = parentId;
        return folderView(folder);
      }
      case "delete_folder": {
        const folder = folders.get(String(args.folderId)) ?? fail("not_found", "This folder no longer exists.");
        const view = folderView(folder);
        if (view.notes > 0 || view.folders > 0) fail("invalid_input", "The folder is not empty. Move or delete what it holds first.");
        for (const n of trashed()) if (n.folderId === folder.id) n.folderId = null;
        for (const l of [...labelMap.values()]) if (l.folder === folder.id) storeLabels({ ...l, folder: null });
        record("folder.delete", folder.id, "allow", "ordinary");
        folders.delete(folder.id);
        return null;
      }
      case "labels":
        return [...labelMap.values()].map((l) => ({ ...l }));
      case "tags":
        return tagList();
      case "set_pinned": {
        const current = labeled(args);
        const pinned = Boolean(args.pinned);
        return storeLabels({ ...current, pinnedAt: pinned ? (current.pinnedAt ?? now()) : null });
      }
      case "set_color": {
        const current = labeled(args);
        return storeLabels({ ...current, color: (args.color as ItemColor | null) ?? null });
      }
      case "set_tags": {
        const current = labeled(args);
        const names: string[] = [];
        for (const typed of args.tags as string[]) {
          const name = tagName(typed);
          const known = tagList().find((t) => t.name.toLowerCase() === name.toLowerCase())?.name ?? name;
          if (!names.some((n) => n.toLowerCase() === known.toLowerCase())) names.push(known);
        }
        if (names.length > 12) fail("invalid_input", "An item can carry at most 12 tags.");
        names.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        return storeLabels({ ...current, tags: names });
      }
      case "tag_items": {
        const kind = args.kind as ItemKind;
        const ids = selection(args);
        const add = (args.add as string[]).map(tagName);
        const remove = (args.remove as string[]).map((t) => tagName(t).toLowerCase());
        const plans = ids.map((id) => {
          if (!itemExists(kind, id)) fail("not_found", "That item no longer exists.");
          const current = labelsOf(kind, id);
          const names = current.tags.filter((t) => !remove.includes(t.toLowerCase()));
          for (const typed of add) {
            const known = tagList().find((t) => t.name.toLowerCase() === typed.toLowerCase())?.name ?? typed;
            if (!names.some((n) => n.toLowerCase() === known.toLowerCase())) names.push(known);
          }
          if (names.length > 12) fail("invalid_input", "An item can carry at most 12 tags, and one of these would have more.");
          return { current, names: names.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())) };
        });
        return plans.map(({ current, names }) => storeLabels({ ...current, tags: names }));
      }
      case "rename_tag": {
        const tag = tagList().find((t) => t.id === String(args.tagId)) ?? fail("not_found", "That tag no longer exists.");
        const name = tagName(String(args.name));
        const target = tagList().find((t) => t.name.toLowerCase() === name.toLowerCase() && t.id !== tag.id)?.name ?? name;
        for (const l of [...labelMap.values()]) {
          if (!l.tags.some((t) => t.toLowerCase() === tag.name.toLowerCase())) continue;
          const tags = [...new Set(l.tags.map((t) => (t.toLowerCase() === tag.name.toLowerCase() ? target : t)))];
          storeLabels({ ...l, tags: tags.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())) });
        }
        return tagList();
      }
      case "delete_tag": {
        const tag = tagList().find((t) => t.id === String(args.tagId)) ?? fail("not_found", "That tag no longer exists.");
        for (const l of [...labelMap.values()]) {
          storeLabels({ ...l, tags: l.tags.filter((t) => t.toLowerCase() !== tag.name.toLowerCase()) });
        }
        return tagList();
      }
      case "set_tag_color": {
        const tag = tagList().find((t) => t.id === String(args.tagId)) ?? fail("not_found", "That tag no longer exists.");
        const color = (args.color as ItemColor | null) ?? null;
        if (color === null) tagColors.delete(tag.name.toLowerCase());
        else tagColors.set(tag.name.toLowerCase(), color);
        return tagList();
      }
      case "chat_groups":
        return groupList();
      case "create_chat_group": {
        const group = { id: nextId(), name: groupName(String(args.name)) };
        groups.set(group.id, group);
        return { ...group, chats: 0 };
      }
      case "rename_chat_group": {
        const group = groups.get(String(args.groupId)) ?? fail("not_found", "That group no longer exists.");
        group.name = groupName(String(args.name), group.id);
        return groupList();
      }
      case "delete_chat_group": {
        const id = String(args.groupId);
        if (!groups.delete(id)) fail("not_found", "That group no longer exists.");
        for (const l of [...labelMap.values()]) if (l.group === id) storeLabels({ ...l, group: null });
        return groupList();
      }
      case "set_chat_group": {
        const ids = selection(args);
        const group = (args.groupId as string | null) ?? null;
        if (group !== null && !groups.has(group)) fail("not_found", "That group no longer exists.");
        for (const id of ids) if (!liveChat(id)) fail("not_found", "That item no longer exists.");
        return ids.map((id) => storeLabels({ ...labelsOf("chat", id), group }));
      }
      case "set_archived": {
        const kind = args.kind as ItemKind;
        const ids = selection(args);
        for (const id of ids) if (!itemExists(kind, id)) fail("not_found", "That item no longer exists.");
        const at = args.archived ? now() : null;
        return ids.map((id) => {
          const current = labelsOf(kind, id);
          return storeLabels({ ...current, archivedAt: at === null ? null : (current.archivedAt ?? at) });
        });
      }
      case "set_chat_folder": {
        const ids = selection(args);
        const folder = (args.folderId as string | null) ?? null;
        if (folder !== null && !folders.has(folder)) fail("not_found", "This folder no longer exists.");
        for (const id of ids) if (!liveChat(id)) fail("not_found", "That item no longer exists.");
        return ids.map((id) => storeLabels({ ...labelsOf("chat", id), folder }));
      }
      case "rename_items": {
        const chat = args.kind === "chat";
        const titles = args.titles as { id: string; title: string }[];
        for (const t of titles) {
          if (!t.title.trim()) fail("invalid_input", "Every title needs at least one character. Nothing was renamed.");
          if (!itemExists(args.kind as ItemKind, t.id)) fail("not_found", "That item no longer exists.");
        }
        const before: { id: string; title: string }[] = [];
        for (const t of titles) {
          const item = chat ? conversations.get(t.id) : notes.get(t.id);
          if (!item || item.title === t.title.trim()) continue;
          before.push({ id: t.id, title: item.title });
          if (chat) item.title = t.title.trim();
          else {
            const n = item as Note;
            writeNote(n.id, n.revision, t.title.trim(), n.body);
            record("note.write", n.id, "allow", "ordinary");
          }
        }
        return before;
      }
      case "duplicate_notes": {
        // Only exact copies: the real likeness rules are tested in Rust.
        const groups = new Map<string, Note[]>();
        for (const n of live().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
          if (n.body.trim()) groups.set(n.body.trim(), [...(groups.get(n.body.trim()) ?? []), n]);
        }
        return [...groups.values()]
          .filter((g) => g.length > 1)
          .map((g) => ({
            notes: g.map((n) => ({ note: summary(n), snippet: n.body, words: n.body.split(/\s+/).length, alike: 100 })),
          }));
      }
      case "preview_merge":
      case "merge_notes": {
        const keep = notes.get(String(args.keepId)) ?? fail("not_found", "This note no longer exists.");
        const others = (args.otherIds as string[]).map((id) => notes.get(id) ?? fail("not_found", "This note no longer exists."));
        let body = keep.body;
        const additions = others.map((o) => {
          const lines = o.body.split("\n").filter((line) => line.trim() && !body.split("\n").includes(line));
          const text = lines.length ? lines.join("\n") : null;
          if (text !== null) body = `${body}\n\n## From “${o.title}”\n\n${text}\n`;
          return { noteId: o.id, title: o.title, text };
        });
        if (cmd === "preview_merge") return additions;
        const previous = body === keep.body ? null : (versions.get(keep.id)?.[0]?.id ?? null);
        if (body !== keep.body) writeNote(keep.id, keep.revision, keep.title, body);
        for (const o of others) o.trashedAt = now();
        record("note.write", keep.id, "allow", "ordinary");
        return {
          note: { ...(notes.get(keep.id) ?? keep) },
          previousVersionId: previous,
          trashed: others.map((o) => o.id),
          addedTags: [],
        };
      }
      case "smart_lists":
        return smartLists.map((l) => ({ ...l }));
      case "create_smart_list": {
        const kind = args.kind as ItemKind;
        const name = String(args.name).trim().split(/\s+/).filter(Boolean).join(" ");
        if (!name || name.length > 40) fail("invalid_input", "A smart list needs a name of at most 40 characters.");
        if (smartLists.some((l) => l.kind === kind && l.name.toLowerCase() === name.toLowerCase())) {
          fail("invalid_input", "There is already a smart list with that name.");
        }
        const created = { id: nextId(), kind, name, filter: String(args.filter) };
        smartLists.push(created);
        return { ...created };
      }
      case "delete_smart_list": {
        const before = smartLists.length;
        smartLists = smartLists.filter((l) => l.id !== String(args.smartListId));
        if (smartLists.length === before) fail("not_found", "That smart list no longer exists.");
        return smartLists.map((l) => ({ ...l }));
      }
      case "suggest_tags": {
        const kind = args.kind as ItemKind;
        const id = String(args.id);
        if (!itemExists(kind, id)) fail("not_found", "That item no longer exists.");
        if (defaultModel === null && kind === "note") fail("invalid_input", "Pick a local model in Chat first; tag ideas come from it.");
        record("provider.send", "ollama", "allow", "ordinary");
        const have = labelsOf(kind, id).tags.map((t) => t.toLowerCase());
        return (options.tagIdeas ?? []).filter((t) => !have.includes(t.toLowerCase())).slice(0, 3);
      }
      case "list_view":
        return listViews.get(String(args.list)) ?? null;
      case "set_list_view":
        listViews.set(String(args.list), String(args.state));
        return null;
      case "notes":
        return live().map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      case "note":
        return { ...(notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.")) };
      case "create_note": {
        const created = note({ title: String(args.title).trim() || "Untitled", folderId: (args.folderId as string | null) ?? null });
        notes.set(created.id, created);
        versions.set(created.id, [{ id: nextId(), noteId: created.id, revision: 1, title: created.title, body: "", savedAt: created.updatedAt }]);
        return { ...created };
      }
      case "save_note":
        return writeNote(String(args.noteId), Number(args.baseRevision), String(args.title), String(args.body));
      case "move_note": {
        const found = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        found.folderId = (args.folderId as string | null) ?? null;
        return { ...found };
      }
      case "delete_note": {
        const id = String(args.noteId);
        const found = notes.get(id) ?? fail("not_found", "This note no longer exists.");
        if (found.trashedAt === null) fail("invalid_input", "Move the note to the trash before deleting it.");
        authorize("note.delete", id, `Delete the note “${found.title}” and its whole history. This cannot be undone.`);
        notes.delete(id);
        versions.delete(id);
        return null;
      }
      case "note_history":
        return (versions.get(String(args.noteId)) ?? []).map((v) => ({
          id: v.id,
          revision: v.revision,
          title: v.title,
          startedAt: v.savedAt,
          savedAt: v.savedAt,
          chars: v.body.length,
        }));
      case "note_version": {
        const version =
          [...versions.values()].flat().find((v) => v.id === args.versionId) ??
          fail("not_found", "This version of the note no longer exists.");
        return { ...version };
      }
      case "restore_note_version": {
        const version =
          (versions.get(String(args.noteId)) ?? []).find((v) => v.id === args.versionId) ??
          fail("not_found", "This version of the note no longer exists.");
        return writeNote(String(args.noteId), Number(args.baseRevision), version.title, version.body);
      }
      case "add_note_image": {
        const id = String(images.size + 1).padStart(32, "0");
        images.set(id, String(args.data));
        record("note.write", String(args.noteId), "allow", "ordinary");
        return `kelume-image:${id}`;
      }
      case "note_image":
        return `data:image/png;base64,${images.get(String(args.imageId)) ?? fail("not_found", "This image is no longer kept.")}`;
      case "note_links": {
        const target = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        const index = titleIndex(live());
        const linkedFrom = live()
          .filter((n) => n.id !== target.id)
          .flatMap((n) => {
            const mentions = n.body
              .split("\n")
              .filter((line) => findLinks(line).some((l) => resolveTarget(index, l.target)?.id === target.id))
              .map((line) => line.replace(/^[-#>]\s+/, "").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1"));
            return mentions.length ? [{ note: summary(n), links: mentions.length, mentions }] : [];
          });
        const linksTo = findLinks(target.body).map((l) => {
          const found = resolveTarget(index, l.target);
          return { title: l.target, note: found ? summary(found) : null };
        });
        const once = [...new Map(linksTo.map((l) => [l.note?.id ?? l.title.toLowerCase(), l])).values()];
        return { linkedFrom, linksTo: once };
      }
      case "relink_note": {
        const target = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        let changed = 0;
        for (const n of live()) {
          const body = renameLinks(n.body, String(args.oldTitle), target.title);
          if (n.id === target.id || body === n.body) continue;
          writeNote(n.id, n.revision, n.title, body);
          changed += 1;
        }
        const own = target.body !== renameLinks(target.body, String(args.oldTitle), target.title);
        return { notes: changed, leftBehind: false, ownLinks: own };
      }
      case "search_notes": {
        const words = String(args.query).toLowerCase().split(/\s+/).filter(Boolean);
        if (words.length === 0) return [];
        return live()
          .filter((n) => words.every((w) => `${n.title} ${n.body}`.toLowerCase().includes(w)))
          .map((n) => ({ note: summary(n), snippet: n.body.replace(/[#*`>]/g, "").trim().slice(0, 180) }));
      }
      case "search_index_status":
      case "rebuild_search_index":
        return { notes: live().length, indexed: live().length, inStep: true };
      case "export_note": {
        const found = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        authorize("data.export", "notes", `Save the note “${found.title}” as a Markdown file in Kelume's data folder.`);
        return { path: `${INFO.dataDir}\\exports\\${found.title}.md`, notes: 1 };
      }
      case "export_notes": {
        const folderId = (args.folderId as string | null | undefined) ?? null;
        const inside = (id: string | null): boolean => {
          if (folderId === null) return true;
          for (let at = id; at !== null; at = folders.get(at)?.parentId ?? null) if (at === folderId) return true;
          return false;
        };
        const count = live().filter((n) => inside(n.folderId)).length;
        authorize("data.export", "notes", "Save notes as Markdown files in a new folder in Kelume's data folder.");
        return { path: `${INFO.dataDir}\\exports\\notes-2026-12-09`, notes: count };
      }
      case "trashed_notes":
        return trashed()
          .map(summary)
          .sort((a, b) => (b.trashedAt ?? "").localeCompare(a.trashedAt ?? ""));
      case "trash_note": {
        const found = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        found.trashedAt = now();
        return { ...found };
      }
      case "restore_note": {
        const found = notes.get(String(args.noteId)) ?? fail("not_found", "This note no longer exists.");
        if (found.folderId !== null && !folders.has(found.folderId)) found.folderId = null;
        found.trashedAt = null;
        return { ...found };
      }
      case "empty_trash": {
        const gone = trashed();
        if (gone.length === 0) return 0;
        authorize("note.delete", "trash", `Delete the ${String(gone.length)} notes in the trash and their history. This cannot be undone.`);
        for (const n of gone) {
          notes.delete(n.id);
          versions.delete(n.id);
        }
        return gone.length;
      }
      default:
        throw new Error(`unexpected command ${cmd}`);
    }
  });

  return {
    calls,
    /** Picks an item of the notification-area menu. */
    tray: (action: "newChat" | "newNote") => {
      trayChannel?.onmessage(action);
    },
    script: (s: ReplyScript) => scripts.push(s),
    /** The title the model gives the next conversation it names. */
    nameNext: (title: string) => titles.push(title),
    setStatus: (s: OllamaStatus) => {
      status = s;
    },
    messagesOf: (id: string) => messages.get(id) ?? [],
    conversationIds: () => [...conversations.keys()],
    audit: () => audit.map((e) => ({ ...e })),
    grants: () => grants.map((g) => ({ ...g })),
    /** Cloud request bodies that were actually "sent", in order. */
    sentBodies: () => [...sentBodies],
    /** Notes as the core holds them now. */
    notes: () => [...notes.values()].map((n) => ({ ...n })),
    /** Saves a note as if from another window. */
    saveElsewhere: (id: string, body: string) => {
      const current = notes.get(id);
      if (current) writeNote(id, current.revision, current.title, body);
    },
    spentNano: () => spentNano,
    zoom: () => zoom,
    lastConversation: () => lastConversation,
    githubRequests: () => githubRequests,
    openedPages: () => [...openedPages],
    /** A list's saved view, as the UI last wrote it (v1.3.3). */
    listView: (list: ListName) => listViews.get(list) ?? null,
    labelsOf: (kind: ItemKind, id: string) => ({ ...labelsOf(kind, id) }),
    /** Publishes a release on the fake GitHub. */
    publish: (version: string | null) => {
      latestRelease = version;
    },
  };
}
/* eslint-enable @typescript-eslint/only-throw-error */

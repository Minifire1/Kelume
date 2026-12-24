import { useCallback, useEffect, useMemo, useState } from "react";

import { api, toUiError, type AppInfo, type AuditChain, type Preferences, type UiError } from "./api/client";
import { ChatSection } from "./chat/ChatSection";
import { HomeSection } from "./home/HomeSection";
import { LabelsProvider, useLabels } from "./organize/labels";
import { UndoProvider } from "./organize/undo";
import { ApprovalProvider } from "./permissions/ApprovalProvider";
import { NotesSection, type OpenNote } from "./notes/NotesSection";
import { SearchPalette } from "./notes/SearchPalette";
import { SettingsSection } from "./sections/SettingsSection";
import type { Command } from "./shell/commands";
import { QuickSwitcher, type SwitchTarget } from "./shell/QuickSwitcher";
import { SECTIONS, type SectionId } from "./shell/sections";
import { ShortcutSheet } from "./shell/ShortcutSheet";
import { Rail } from "./shell/Rail";
import { ReplyNotice } from "./shell/ReplyNotice";
import { StartupError } from "./shell/StartupError";
import { StatusBar } from "./shell/StatusBar";
import { useCloudStatus } from "./shell/cloud";
import { PrintProvider } from "./shell/print";
import { useOllamaStatus } from "./shell/ollama";
import { Field } from "./living/Field";
import { fieldEnergy, IDLE, modelState, type ChatActivity } from "./living/modelState";
import { living } from "./living/engine";
import { useAppliedColors } from "./shell/colors";
import { useAppliedMotion } from "./shell/motion";
import { configureSoundVariation, useInterfaceSounds, useSoundWhen } from "./sound";
import { useAppliedTheme } from "./shell/theme";
import { stepZoom, useAppliedTextSize, useZoomKeys, ZOOM_DEFAULT } from "./shell/view";
import { TopBar } from "./shell/TopBar";
import { Welcome } from "./shell/Welcome";
import { useUpdates } from "./updates/useUpdates";
import { WhatsNew } from "./updates/WhatsNew";
import type { NoteRef } from "./chat/Composer";

type Boot =
  | { state: "loading" }
  | { state: "ready"; info: AppInfo; prefs: Preferences }
  | { state: "failed"; error: UiError };

/** `initialSection` is for tests; the app opens on Home. */
export function App({ initialSection = "home" }: { initialSection?: SectionId } = {}) {
  const [boot, setBoot] = useState<Boot>({ state: "loading" });
  const [section, setSection] = useState<SectionId>(initialSection);
  // True only when the section was opened from the keyboard shortcut.
  const [focusHeading, setFocusHeading] = useState(false);
  /** The one overlay open from the keyboard or the top bar, if any (v1.2.3). */
  const [overlay, setOverlay] = useState<"palette" | "switcher" | "shortcuts" | null>(null);
  /** A new note asked for from the palette; Notes takes it once. */
  const [newNoteRequest, setNewNoteRequest] = useState<number | null>(null);
  const [openNote, setOpenNote] = useState<OpenNote | null>(null);
  /** Home asked the chat to open a conversation (null: a new one). */
  const [chatRequest, setChatRequest] = useState<{ id: string | null; seq: number } | null>(null);
  /** What the chat is doing, for the Nucleus and the Field. */
  const [chatActivity, setChatActivity] = useState<ChatActivity>(IDLE);
  /** Ctrl+K asked to open a trash (v1.3.2). */
  const [chatTrashRequest, setChatTrashRequest] = useState<number | null>(null);
  const [notesTrashRequest, setNotesTrashRequest] = useState<number | null>(null);
  /** Ctrl+K asked for the duplicate notes (v1.3.5). */
  const [duplicatesRequest, setDuplicatesRequest] = useState<number | null>(null);
  /** Ctrl+K asked to import notes (v1.4.3). */
  const [importRequest, setImportRequest] = useState<number | null>(null);
  /** A note the Notes section asked to attach to the next chat message. */
  const [incomingNote, setIncomingNote] = useState<{ note: NoteRef; seq: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.appInfo(), api.preferences()])
      .then(([info, prefs]) => {
        if (cancelled) return;
        setBoot({ state: "ready", info, prefs });
        // Chat reopens the conversation that was open last time.
        if (prefs.lastConversation) setChatRequest({ id: prefs.lastConversation, seq: 1 });
      })
      .catch((e: unknown) => {
        if (!cancelled) setBoot({ state: "failed", error: toUiError(e) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const prefs = boot.state === "ready" ? boot.prefs : undefined;
  useAppliedTheme(prefs?.theme);
  useAppliedMotion(prefs?.motion);
  useAppliedColors(prefs?.colors);
  useInterfaceSounds(prefs?.sound);
  useAppliedTextSize(prefs?.textSize);
  useEffect(() => {
    configureSoundVariation(prefs?.behaviours.soundVariation ?? true);
  }, [prefs?.behaviours.soundVariation]);
  const ollama = useOllamaStatus(boot.state === "ready", prefs?.ollamaUrl);
  const cloud = useCloudStatus(boot.state === "ready");
  const nucleusState = modelState(ollama.status, chatActivity);
  const idleOn = (prefs?.behaviours.idleAnimation ?? true) && (nucleusState === "ready" || nucleusState === "waking");
  useEffect(() => {
    living.setIdle(idleOn);
  }, [idleOn]);
  useEffect(() => {
    living.setField(fieldEnergy(nucleusState), chatActivity.cloud && chatActivity.phase !== "idle");
  }, [nucleusState, chatActivity]);
  const welcoming = boot.state === "ready" && !boot.prefs.welcomeDone;
  // No check during the welcome screen: it explains nothing about it yet.
  const update = useUpdates(boot.state === "ready" && !welcoming, prefs?.updateCheck);
  useSoundWhen(nucleusState === "waking", "wake");
  useSoundWhen(update.status?.available ?? false, "notify");
  /** "What's new" opened from Settings: the current version only. */
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  /** Bumped when the status bar sends the user to Settings › Updates. */
  const [updatesFocus, setUpdatesFocus] = useState(0);

  const setPrefs = useCallback((next: Preferences) => {
    setBoot((current) => (current.state === "ready" ? { ...current, prefs: next } : current));
  }, []);

  /** Applies at once; the shell saves it and zooms the window. Undone if that fails. */
  const changeZoom = useCallback((zoom: number) => {
    let before: number | undefined;
    setBoot((current) => {
      if (current.state !== "ready") return current;
      before = current.prefs.zoom;
      return { ...current, prefs: { ...current.prefs, zoom } };
    });
    api.setZoom(zoom).catch(() => {
      setBoot((current) =>
        current.state === "ready" && before !== undefined && current.prefs.zoom === zoom
          ? { ...current, prefs: { ...current.prefs, zoom: before } }
          : current,
      );
    });
  }, []);
  useZoomKeys(prefs?.zoom, changeZoom);

  const setChain = useCallback((auditChain: AuditChain) => {
    setBoot((current) => (current.state === "ready" ? { ...current, info: { ...current.info, auditChain } } : current));
  }, []);

  // "In memory" comes from Ollama and goes stale after its keep-alive: ask again on arriving at Home.
  const { refresh: refreshOllama } = ollama;
  useEffect(() => {
    if (section === "home") refreshOllama();
  }, [section, refreshOllama]);

  /** The chat of a reply that finished while Chat was away (v1.2.2). */
  const [notice, setNotice] = useState<{ id: string; title: string; seq: number } | null>(null);
  const replyNoticeOn = prefs?.behaviours.replyNotice ?? true;
  const onReplyFinishedAway = useCallback(
    (id: string, title: string) => {
      // A new seq restarts the notice (and its timer) even for the same chat.
      if (replyNoticeOn) setNotice((prev) => ({ id, title, seq: (prev?.seq ?? 0) + 1 }));
    },
    [replyNoticeOn],
  );
  const dismissNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const select = useCallback((id: SectionId, fromKeyboard: boolean) => {
    // Arriving in Chat is what the reply notice was for.
    if (id === "chat") setNotice(null);
    setSection(id);
    setFocusHeading(fromKeyboard);
  }, []);

  const showNote = useCallback((noteId: string) => {
    setOverlay(null);
    setSection("notes");
    setFocusHeading(false);
    setOpenNote((prev) => ({ noteId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const openChat = useCallback((id: string | null) => {
    setSection("chat");
    setFocusHeading(false);
    setChatRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const attachToChat = useCallback((note: NoteRef) => {
    setSection("chat");
    setFocusHeading(false);
    setIncomingNote((prev) => ({ note, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  /** The note open beside the chat (v1.4.2); null when the panel is closed. */
  const [side, setSide] = useState<{ noteId: string | null } | null>(null);
  const showBeside = useCallback((noteId: string | null) => {
    setSection("chat");
    setFocusHeading(false);
    setNotice(null);
    // With no note named, one already open stays.
    setSide((prev) => ({ noteId: noteId ?? prev?.noteId ?? null }));
  }, []);

  const openSettings = useCallback(() => {
    select("settings", false);
  }, [select]);

  const showUpdate = useCallback(() => {
    setSection("settings");
    setFocusHeading(false);
    setUpdatesFocus((n) => n + 1);
  }, []);

  const closeWhatsNew = useCallback(() => {
    setWhatsNewOpen(false);
    if (boot.state !== "ready" || !boot.prefs.showWhatsNew) return;
    api
      .finishWhatsNew()
      .then(setPrefs)
      .catch(() => {
        // Not recorded: it opens again next start, which is harmless.
        setBoot((current) =>
          current.state === "ready" ? { ...current, prefs: { ...current.prefs, showWhatsNew: false } } : current,
        );
      });
  }, [boot, setPrefs]);

  const zoom = prefs?.zoom;
  const commands = useMemo<Command[]>(
    () => [
      ...SECTIONS.map((s) => ({
        id: `go-${s.id}`,
        label: `Go to ${s.label}`,
        keywords: s.id === "settings" ? ["preferences", "options"] : [],
        shortcut: `Ctrl+${s.key.toUpperCase()}`,
        run: () => {
          select(s.id, true);
        },
      })),
      {
        id: "new-chat",
        label: "New chat",
        keywords: ["start", "conversation", "ask"],
        run: () => {
          openChat(null);
        },
      },
      {
        id: "new-note",
        label: "New note",
        keywords: ["write", "create"],
        run: () => {
          setSection("notes");
          setFocusHeading(false);
          setNewNoteRequest((n) => (n ?? 0) + 1);
        },
      },
      {
        id: "note-beside",
        label: "Open a note beside the chat",
        keywords: ["split", "side by side", "two", "view"],
        run: () => {
          showBeside(null);
        },
      },
      {
        id: "chat-trash",
        label: "Open the chat trash",
        keywords: ["deleted", "restore", "recover", "bin", "conversations"],
        run: () => {
          setSection("chat");
          setFocusHeading(false);
          setChatTrashRequest((n) => (n ?? 0) + 1);
        },
      },
      {
        id: "notes-trash",
        label: "Open the notes trash",
        keywords: ["deleted", "restore", "recover", "bin"],
        run: () => {
          setSection("notes");
          setFocusHeading(false);
          setNotesTrashRequest((n) => (n ?? 0) + 1);
        },
      },
      {
        id: "duplicates",
        label: "Find duplicate notes",
        keywords: ["merge", "copies", "similar", "identical"],
        run: () => {
          setSection("notes");
          setFocusHeading(false);
          setDuplicatesRequest((n) => (n ?? 0) + 1);
        },
      },
      {
        id: "import-notes",
        label: "Import notes from Obsidian or a folder",
        keywords: ["markdown", "vault", "bring", "open files"],
        run: () => {
          setSection("notes");
          setFocusHeading(false);
          setImportRequest((n) => (n ?? 0) + 1);
        },
      },
      {
        id: "tag-settings",
        label: "Rename, color or delete tags",
        keywords: ["tags", "tag colors", "labels", "organize"],
        run: () => {
          select("settings", false);
        },
      },
      {
        id: "switcher",
        label: "Go to a chat or note by name",
        keywords: ["open", "jump", "switch", "quick"],
        shortcut: "Ctrl+O",
        run: () => {
          setOverlay("switcher");
        },
      },
      {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        keywords: ["keys", "hotkeys", "help", "cheat sheet"],
        shortcut: "F1",
        run: () => {
          setOverlay("shortcuts");
        },
      },
      ...(zoom === undefined
        ? []
        : [
            {
              id: "zoom-in",
              label: "Zoom in",
              keywords: ["bigger", "larger"],
              shortcut: "Ctrl+=",
              run: () => {
                changeZoom(stepZoom(zoom, 1));
              },
            },
            {
              id: "zoom-out",
              label: "Zoom out",
              keywords: ["smaller"],
              shortcut: "Ctrl+−",
              run: () => {
                changeZoom(stepZoom(zoom, -1));
              },
            },
            {
              id: "zoom-reset",
              label: "Reset zoom",
              keywords: ["actual size", "100"],
              shortcut: "Ctrl+0",
              run: () => {
                changeZoom(ZOOM_DEFAULT);
              },
            },
          ]),
      {
        id: "whats-new",
        label: "What's new in this version",
        keywords: ["release notes", "changes", "version"],
        run: () => {
          setWhatsNewOpen(true);
        },
      },
      {
        id: "updates",
        label: "Check for updates",
        keywords: ["version", "upgrade", "new release"],
        run: showUpdate,
      },
    ],
    [select, openChat, showBeside, showUpdate, changeZoom, zoom],
  );

  const runCommand = useCallback((command: Command) => {
    // Closed first, so a command that opens another overlay replaces this one.
    setOverlay(null);
    command.run();
  }, []);

  const openSwitchTarget = useCallback(
    (target: SwitchTarget) => {
      setOverlay(null);
      if (target.kind === "note") showNote(target.id);
      else openChat(target.id);
    },
    [showNote, openChat],
  );

  const closeOverlay = useCallback(() => {
    setOverlay(null);
  }, []);

  // The notification-area menu's New chat and New note (v1.2.4). Subscribed
  // once boot is done, so an action picked while loading is delivered then.
  const trayReady = boot.state === "ready" && !welcoming;
  useEffect(() => {
    if (!trayReady) return;
    api
      .watchTray((action) => {
        if (action === "newChat") openChat(null);
        else {
          setSection("notes");
          setFocusHeading(false);
          setNewNoteRequest((n) => (n ?? 0) + 1);
        }
      })
      .catch(() => {
        // No tray (or a browser preview): nothing to listen to.
      });
  }, [trayReady, openChat]);

  const takeNewNote = useCallback(() => {
    setNewNoteRequest(null);
  }, []);
  const takeNotesTrash = useCallback(() => {
    setNotesTrashRequest(null);
  }, []);
  const takeImport = useCallback(() => {
    setImportRequest(null);
  }, []);
  const takeDuplicates = useCallback(() => {
    setDuplicatesRequest(null);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (welcoming) return;
      // F1 too: on many layouts (Italian, German) "/" needs Shift. The key
      // code is not used: on an Italian keyboard that key is "-" (zoom out).
      const sheet =
        (event.key === "F1" && !event.ctrlKey && !event.altKey && !event.metaKey) ||
        (event.ctrlKey && !event.altKey && !event.metaKey && event.key === "/");
      if (!sheet && (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const opens = sheet ? "shortcuts" : key === "k" ? "palette" : key === "o" ? "switcher" : null;
      if (opens) {
        event.preventDefault();
        // The same keys again close what they opened.
        setOverlay((current) => (current === opens ? null : opens));
        return;
      }
      const target = SECTIONS.find((s) => s.key === event.key.toLowerCase() || s.alias === event.key);
      if (target) {
        event.preventDefault();
        select(target.id, true);
      }
    }
    // Capture, so Ctrl+K works while typing in the note editor too.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [select, welcoming]);

  if (boot.state === "failed") return <StartupError error={boot.error} />;

  if (welcoming) {
    return (
      <Welcome
        info={boot.info}
        prefs={boot.prefs}
        ollama={ollama}
        onPreferencesSaved={setPrefs}
        onDone={(next, then) => {
          setPrefs(next);
          select(then, true);
        }}
      />
    );
  }

  return (
    <ApprovalProvider>
      <PrintProvider>
      <LabelsProvider>
      <UndoProvider>
      <div className="shell">
        <Rail
          current={section}
          onSelect={(id) => {
            select(id, false);
          }}
          version={boot.state === "ready" ? boot.info.appVersion : undefined}
          state={nucleusState}
          cloud={chatActivity.cloud && chatActivity.phase !== "idle"}
        />
        <TopBar
          section={section}
          ollama={ollama.status}
          state={nucleusState}
          cloud={chatActivity.cloud && chatActivity.phase !== "idle"}
          defaultModel={prefs?.defaultModel ?? null}
          activeModel={chatActivity.phase === "idle" ? null : (chatActivity.model ?? null)}
          onSearch={() => {
            if (boot.state === "ready") setOverlay("palette");
          }}
        />
        <Field />
        <main className="shell-main">
          {boot.state === "ready" && (
            // Always mounted once ready, hidden behind other sections, so a
            // reply being written keeps streaming in while the user is away.
            <ChatSection
              key="chat"
              active={section === "chat"}
              ollama={ollama}
              cloud={cloud}
              defaultModel={boot.prefs.defaultModel}
              onModelUsed={(model) => {
                setPrefs({ ...boot.prefs, defaultModel: model });
              }}
              onOpenSettings={openSettings}
              onActivity={setChatActivity}
              onReplyFinishedAway={onReplyFinishedAway}
              onOpenNote={showNote}
              incomingNote={incomingNote}
              openRequest={chatRequest}
              restoreId={boot.prefs.lastConversation}
              focusOnMount={focusHeading}
              trashRequest={chatTrashRequest}
              side={side}
              onSide={setSide}
              onAttachToChat={attachToChat}
            />
          )}
          {boot.state === "loading" ? (
            <p className="loading">Opening workspace…</p>
          ) : section === "chat" ? null : section === "home" ? (
            <HomeSection
              key="home"
              ollama={ollama.status}
              cloud={cloud.status}
              state={nucleusState}
              cloudActive={chatActivity.cloud && chatActivity.phase !== "idle"}
              activeModel={chatActivity.phase === "idle" ? null : (chatActivity.model ?? null)}
              defaultModel={boot.prefs.defaultModel}
              focusOnMount={focusHeading}
              onOpenChat={openChat}
              onOpenNotes={() => {
                select("notes", false);
              }}
              onOpenNote={showNote}
              onSearch={() => {
                setOverlay("palette");
              }}
              onRefreshOllama={refreshOllama}
            />
          ) : section === "notes" ? (
            <NotesSection
              key="notes"
              focusOnMount={focusHeading}
              open={openNote}
              onAttachToChat={attachToChat}
              createRequest={newNoteRequest}
              onCreateTaken={takeNewNote}
              trashRequest={notesTrashRequest}
              onTrashTaken={takeNotesTrash}
              duplicatesRequest={duplicatesRequest}
              onDuplicatesTaken={takeDuplicates}
              importRequest={importRequest}
              onImportTaken={takeImport}
              onOpenChat={openChat}
              onBeside={showBeside}
            />
          ) : (
            <SettingsSection
              key="settings"
              info={boot.info}
              prefs={boot.prefs}
              onPreferencesSaved={setPrefs}
              onChainChecked={setChain}
              ollama={ollama}
              cloud={cloud}
              update={update}
              onShowWhatsNew={() => {
                setWhatsNewOpen(true);
              }}
              updatesFocus={updatesFocus}
              focusOnMount={focusHeading}
            />
          )}
        </main>
        {overlay === "palette" && boot.state === "ready" && (
          <Palette
            onClose={closeOverlay}
            onOpen={(note) => {
              showNote(note.id);
            }}
            commands={commands}
            onRun={runCommand}
            onRestored={(item) => {
              setOverlay(null);
              if (item.kind === "note") showNote(item.id);
              else openChat(item.id);
            }}
            onGo={(section) => {
              setSection(section);
              setFocusHeading(false);
            }}
          />
        )}
        {overlay === "switcher" && boot.state === "ready" && (
          <QuickSwitcher onClose={closeOverlay} onOpen={openSwitchTarget} />
        )}
        {overlay === "shortcuts" && <ShortcutSheet onClose={closeOverlay} />}
        {boot.state === "ready" && (boot.prefs.showWhatsNew || whatsNewOpen) && (
          <WhatsNew
            current={boot.info.appVersion}
            since={whatsNewOpen ? null : boot.prefs.lastSeenVersion}
            onClose={closeWhatsNew}
          />
        )}
        {notice && section !== "chat" && (
          <ReplyNotice
            key={notice.seq}
            title={notice.title}
            onOpen={() => {
              openChat(notice.id);
              setNotice(null);
            }}
            onDismiss={dismissNotice}
          />
        )}
        <StatusBar
          info={boot.state === "ready" ? boot.info : undefined}
          ollama={ollama.status}
          cloud={cloud.status}
          update={update.status}
          onShowUpdate={showUpdate}
        />
      </div>
      </UndoProvider>
      </LabelsProvider>
      </PrintProvider>
    </ApprovalProvider>
  );
}

/**
 * Ctrl+K with the commands that come from organizing (v1.3.4): open either
 * archive, and every smart list. They live with the labels, so they are
 * added here, inside LabelsProvider.
 */
function Palette({
  commands,
  onGo,
  ...rest
}: Omit<Parameters<typeof SearchPalette>[0], "commands"> & {
  commands: Command[];
  onGo: (section: "chat" | "notes") => void;
}) {
  const labels = useLabels();
  const listCommands: Command[] = [
    ...(["chat", "note"] as const).map((kind) => ({
      id: `archived-${kind}`,
      label: kind === "chat" ? "Open archived chats" : "Open archived notes",
      keywords: ["archive", "hidden", "unarchive"],
      run: () => {
        onGo(kind === "chat" ? "chat" : "notes");
        labels.askList({ kind, show: { type: "archived" } });
      },
    })),
    ...labels.smartLists.map((l) => ({
      id: `smart-${l.id}`,
      label: `Smart list: ${l.name} (${l.kind === "chat" ? "chats" : "notes"})`,
      keywords: ["filter", "saved"],
      run: () => {
        onGo(l.kind === "chat" ? "chat" : "notes");
        labels.askList({ kind: l.kind, show: { type: "smart", id: l.id } });
      },
    })),
  ];
  return <SearchPalette commands={[...commands, ...listCommands]} {...rest} />;
}

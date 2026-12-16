import { useCallback, useEffect, useState } from "react";

import { api, toUiError, type AppInfo, type AuditChain, type Preferences, type UiError } from "./api/client";
import { ChatSection } from "./chat/ChatSection";
import { HomeSection } from "./home/HomeSection";
import { ApprovalProvider } from "./permissions/ApprovalProvider";
import { NotesSection, type OpenNote } from "./notes/NotesSection";
import { SearchPalette } from "./notes/SearchPalette";
import { SettingsSection } from "./sections/SettingsSection";
import { SECTIONS, type SectionId } from "./shell/sections";
import { Rail } from "./shell/Rail";
import { ReplyNotice } from "./shell/ReplyNotice";
import { StartupError } from "./shell/StartupError";
import { StatusBar } from "./shell/StatusBar";
import { useCloudStatus } from "./shell/cloud";
import { useOllamaStatus } from "./shell/ollama";
import { Field } from "./living/Field";
import { fieldEnergy, IDLE, modelState, type ChatActivity } from "./living/modelState";
import { living } from "./living/engine";
import { useAppliedColors } from "./shell/colors";
import { useAppliedMotion } from "./shell/motion";
import { configureSoundVariation, useInterfaceSounds, useSoundWhen } from "./sound";
import { useAppliedTheme } from "./shell/theme";
import { useAppliedTextSize, useZoomKeys } from "./shell/view";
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
  const [searching, setSearching] = useState(false);
  const [openNote, setOpenNote] = useState<OpenNote | null>(null);
  /** Home asked the chat to open a conversation (null: a new one). */
  const [chatRequest, setChatRequest] = useState<{ id: string | null; seq: number } | null>(null);
  /** What the chat is doing, for the Nucleus and the Field. */
  const [chatActivity, setChatActivity] = useState<ChatActivity>(IDLE);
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
    setSearching(false);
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

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (welcoming) return;
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearching(true);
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
            if (boot.state === "ready") setSearching(true);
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
              focusOnMount={focusHeading}
              onOpenChat={openChat}
              onOpenNotes={() => {
                select("notes", false);
              }}
              onOpenNote={showNote}
              onSearch={() => {
                setSearching(true);
              }}
            />
          ) : section === "notes" ? (
            <NotesSection
              key="notes"
              focusOnMount={focusHeading}
              open={openNote}
              onAttachToChat={attachToChat}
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
        {searching && boot.state === "ready" && (
          <SearchPalette
            onClose={() => {
              setSearching(false);
            }}
            onOpen={(note) => {
              showNote(note.id);
            }}
          />
        )}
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
    </ApprovalProvider>
  );
}

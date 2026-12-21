import { useEffect, useRef, useState } from "react";

import {
  api,
  toUiError,
  type CloudStatus,
  type Conversation,
  type NoteSummary,
  type OllamaStatus,
  type ReplyTime,
  type UiError,
} from "../api/client";
import { shortDate, usd } from "../chat/format";
import { Threads } from "../living/Threads";
import { shownModel } from "../living/modelState";
import type { ModelState } from "../living/nucleusDraw";
import { useLabels } from "../organize/labels";
import { ColorMark } from "../organize/marks";
import { CoreDial } from "./CoreDial";
import { greeting, hourBuckets, spanLine, startOfDay, todaySpan, WEEK_DAYS, weekBuckets } from "./dial";
import { ModelShelf } from "./ModelShelf";
import { WeekStrip } from "./WeekStrip";

interface Props {
  ollama: OllamaStatus | null;
  cloud: CloudStatus | null;
  state: ModelState;
  /** A cloud reply is being written: the dial turns Ice. */
  cloudActive: boolean;
  /** The model writing a reply right now, if any (v1.2.5). */
  activeModel: string | null;
  /** The model last used to send a message (v1.2.5). */
  defaultModel: string | null;
  focusOnMount: boolean;
  /** Opens a conversation, or a new one for `null`. */
  onOpenChat: (id: string | null) => void;
  onOpenNotes: () => void;
  onOpenNote: (id: string) => void;
  onSearch: () => void;
  /** Asks for a fresh look at Ollama, e.g. after a model was loaded. */
  onRefreshOllama: () => void;
}

const RECENT = 5;

/** The Home screen: the Core dial with real facts, the way back into recent work, and what is one key away. */
export function HomeSection({
  ollama,
  cloud,
  state,
  cloudActive,
  activeModel,
  defaultModel,
  focusOnMount,
  onOpenChat,
  onOpenNotes,
  onOpenNote,
  onSearch,
  onRefreshOllama,
}: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  /** Every reply of the last seven days; the dial and "Today" use today's. */
  const [weekReplies, setWeekReplies] = useState<ReplyTime[]>([]);
  const [error, setError] = useState<UiError | null>(null);
  const [now] = useState(() => new Date());

  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  useEffect(() => {
    let cancelled = false;
    const weekStart = startOfDay(new Date(), WEEK_DAYS - 1).toISOString();
    Promise.all([api.conversations(""), api.notes(), api.replyTimes(weekStart)])
      .then(([c, n, r]) => {
        if (cancelled) return;
        setChats(c);
        setNotes(n.filter((note) => note.trashedAt === null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        setWeekReplies(r);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toUiError(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const installed = ollama?.state === "ready" ? ollama.models : [];
  const loaded = new Set(ollama?.loadedModels ?? []);
  const models = installed.map((m) => ({ name: m.name, loaded: loaded.has(m.name) }));
  const week = weekBuckets(
    weekReplies,
    (chats ?? []).map((c) => c.createdAt),
    (notes ?? []).map((n) => n.createdAt),
    now,
  );
  const today = todaySpan(weekReplies, now);
  const hours = hourBuckets(weekReplies, now);
  const capNano = (cloud?.budget.capCents ?? 0) * 1e7;
  const spendShare = cloud?.keySaved && capNano > 0 ? cloud.budget.spentNanoUsd / capNano : null;
  // The same name as the top bar (v1.2.5): the model writing, else the one
  // in memory that was used last, else the last one used.
  const model = shownModel(ollama, activeModel, defaultModel) ?? undefined;

  const labels = useLabels();
  // Archived items (v1.3.4) stay off Home.
  const recentChats = (chats ?? []).filter((c) => !labels.archived("chat", c.id));
  const recentNotes = (notes ?? []).filter((n) => !labels.archived("note", n.id));
  // Favorites strip (v1.3.4): every pinned chat and note, most recently pinned first.
  const favorites = [
    ...recentChats.map((c) => ({ kind: "chat" as const, id: c.id, title: c.title })),
    ...recentNotes.map((n) => ({ kind: "note" as const, id: n.id, title: n.title || "Untitled" })),
  ]
    .flatMap((item) => {
      const at = labels.get(item.kind, item.id)?.pinnedAt;
      return at ? [{ ...item, at }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  const lastChat = recentChats[0];

  return (
    <section className="home" aria-labelledby="home-heading">
      <Threads />
      <div className="home-grid">
        <div className="home-dialbox">
          <CoreDial
            state={state}
            cloud={cloudActive}
            models={models}
            hours={hours}
            currentHour={now.getHours()}
            spendShare={spendShare}
            word={stateTitle(state)}
            hint={stateHint(state, ollama, model, cloudActive)}
          />
          <dl className="callouts">
            <div className="callout callout-models">
              <dt className="label">Models</dt>
              <dd>{ollama?.state === "ready" ? `${loaded.size} of ${installed.length} loaded` : "Ollama not running"}</dd>
            </div>
            <div className="callout callout-today">
              <dt className="label">Today</dt>
              <dd>{today.count === 0 ? "No replies yet" : `${today.count} ${today.count === 1 ? "reply" : "replies"}`}</dd>
              {today.count > 0 && <dd className="callout-sub mono">{spanLine(today)}</dd>}
            </div>
            <div className="callout callout-cloud">
              <dt className="label">Cloud spend</dt>
              <dd>{cloud?.keySaved ? `${usd(cloud.budget.spentNanoUsd)} of ${usd(capNano)}` : "Cloud is off"}</dd>
              {!cloud?.keySaved && <dd className="callout-sub mono">no key saved</dd>}
            </div>
          </dl>
        </div>

        <div className="home-side">
          <p className="label">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 id="home-heading" className="home-heading" tabIndex={-1} ref={heading}>
            {greeting(now)}
            <br />
            What are we <em>working on</em>?
          </h1>
          <p className="home-sub">Everything stays on this PC unless you choose a cloud model.</p>

          <ol className="quick" aria-label="Start here">
            <li>
              <button
                type="button"
                className="quick-item"
                disabled={!lastChat}
                onClick={() => {
                  if (lastChat) onOpenChat(lastChat.id);
                }}
              >
                <span className="quick-n mono" aria-hidden="true">01</span>
                <b>Continue last chat</b>
                <span className="quick-d">{lastChat?.title ?? "no chats yet"}</span>
              </button>
            </li>
            <li>
              <button type="button" className="quick-item" onClick={() => { onOpenChat(null); }}>
                <span className="quick-n mono" aria-hidden="true">02</span>
                <b>New chat</b>
                <span className="quick-d mono">Ctrl N in Chat</span>
              </button>
            </li>
            <li>
              <button type="button" className="quick-item" onClick={onOpenNotes}>
                <span className="quick-n mono" aria-hidden="true">03</span>
                <b>Open notes</b>
                <span className="quick-d">{notes ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : ""}</span>
              </button>
            </li>
            <li>
              <button type="button" className="quick-item" onClick={onSearch}>
                <span className="quick-n mono" aria-hidden="true">04</span>
                <b>Find a note</b>
                <span className="quick-d mono">Ctrl K</span>
              </button>
            </li>
          </ol>

          {error && (
            <p className="notice-error" role="alert">
              Recent work could not be read: {error.message}
            </p>
          )}

          {favorites.length > 0 && (
            <nav className="favorites" aria-label="Pinned">
              <h2 className="tab-title">Pinned</h2>
              <ul className="favorites-strip">
                {favorites.map((f) => (
                  <li key={`${f.kind}-${f.id}`}>
                    <button
                      type="button"
                      className="favorite"
                      onClick={() => {
                        if (f.kind === "chat") onOpenChat(f.id);
                        else onOpenNote(f.id);
                      }}
                    >
                      <span className="palette-kind mono" data-kind={f.kind}>
                        {f.kind === "chat" ? "Chat" : "Note"}
                      </span>
                      <ColorMark labels={labels.get(f.kind, f.id)} />
                      <span className="favorite-title">{f.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div className="recent">
            <div>
              <h2 className="tab-title">Recent chats</h2>
              {chats && recentChats.length === 0 && <p className="recent-empty">Chats you start appear here.</p>}
              <ul className="recent-list">
                {recentChats.slice(0, RECENT).map((c) => (
                  <li key={c.id}>
                    <button type="button" className="recent-row" onClick={() => { onOpenChat(c.id); }}>
                      <span>{c.title}</span>
                      <span className="mono">{shortDate(c.updatedAt, now)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="tab-title">Recent notes</h2>
              {notes && recentNotes.length === 0 && <p className="recent-empty">Notes you write appear here.</p>}
              <ul className="recent-list">
                {recentNotes.slice(0, RECENT).map((n) => (
                  <li key={n.id}>
                    <button type="button" className="recent-row" onClick={() => { onOpenNote(n.id); }}>
                      <span>{n.title || "Untitled"}</span>
                      <span className="mono">{shortDate(n.updatedAt, now)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>

      <div className="home-foot">
        <WeekStrip days={week} loaded={chats !== null && notes !== null} />
        <ModelShelf ollama={ollama} onChanged={onRefreshOllama} />
      </div>
    </section>
  );
}

function stateTitle(state: ModelState): string {
  return state.toUpperCase();
}

function stateHint(state: ModelState, ollama: OllamaStatus | null, model: string | undefined, cloudActive: boolean): string {
  if (cloudActive && (state === "thinking" || state === "speaking")) return "Claude · working";
  if (!ollama) return "checking Ollama";
  if (ollama.state === "unreachable") return "Ollama is not running";
  if (ollama.state === "error") return "Ollama is not answering";
  const name = model ?? "no model installed";
  switch (state) {
    case "asleep":
      return model ? `${name} · wakes when you ask` : name;
    case "ready":
      return `${name} · in memory`;
    case "waking":
      return `${name} · loading`;
    case "thinking":
    case "speaking":
      return `${name} · working`;
    case "fault":
      return name;
  }
}

import type { OllamaStatus } from "../api/client";
import type { ModelState } from "./nucleusDraw";

/** What the chat is doing right now. */
export interface ChatActivity {
  /** `thinking`: a reply was asked for and no text has come yet. `speaking`: text is arriving. */
  phase: "idle" | "thinking" | "speaking";
  /** The reply comes from a cloud model. */
  cloud: boolean;
  /** The model writing the reply, for the top bar's name (v1.2.2). */
  model?: string | null;
}

export const IDLE: ChatActivity = { phase: "idle", cloud: false };

/**
 * The model name the top bar and Home show, from facts only (v1.2.2): the
 * model writing the reply right now, else the one Ollama holds in memory
 * (the last one used if it is among them, v1.2.5), else the last one used
 * if it is installed, else the first installed.
 */
export function shownModel(ollama: OllamaStatus | null, activeModel: string | null, defaultModel: string | null): string | null {
  if (activeModel) return activeModel;
  if (ollama?.state !== "ready") return null;
  const installed = ollama.models.map((m) => m.name);
  // Several in memory: the one used last is the one the user is working with (v1.2.5).
  if (defaultModel && ollama.loadedModels.includes(defaultModel) && installed.includes(defaultModel)) return defaultModel;
  const loaded = ollama.loadedModels.find((name) => installed.includes(name));
  if (loaded) return loaded;
  return defaultModel && installed.includes(defaultModel) ? defaultModel : (installed[0] ?? null);
}

/**
 * The state the Nucleus shows, from facts only:
 * - Ollama answers with an error: fault.
 * - A reply is being written: speaking once text arrives; before that
 *   thinking, or waking when a local model is still being loaded.
 * - Otherwise a model held in memory is ready, and none (or Ollama not
 *   running, or not asked yet) is asleep.
 */
export function modelState(ollama: OllamaStatus | null, activity: ChatActivity): ModelState {
  if (activity.phase === "speaking") return "speaking";
  if (activity.phase === "thinking") {
    const loaded = (ollama?.loadedModels.length ?? 0) > 0;
    return activity.cloud || loaded ? "thinking" : "waking";
  }
  if (ollama?.state === "error") return "fault";
  return ollama?.state === "ready" && ollama.loadedModels.length > 0 ? "ready" : "asleep";
}

/** How lit the Field is for a state: 0 to 1. */
export function fieldEnergy(state: ModelState): number {
  switch (state) {
    case "asleep":
      return 0.12;
    case "waking":
      return 0.5;
    case "ready":
      return 0.25;
    case "thinking":
      return 0.65;
    case "speaking":
      return 0.9;
    case "fault":
      return 0.2;
  }
}

/** The state in words, for the model chip. */
export function stateWord(state: ModelState, ollama: OllamaStatus | null): string {
  if (!ollama) return "checking";
  if (ollama.state === "unreachable") return "not running";
  if (ollama.state === "error") return "not answering";
  return ollama.models.length === 0 && state === "asleep" ? "no models" : state;
}

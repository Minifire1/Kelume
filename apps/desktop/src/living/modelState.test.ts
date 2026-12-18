import { describe, expect, it } from "vitest";

import type { OllamaStatus } from "../api/client";
import { fieldEnergy, IDLE, modelState, stateWord } from "./modelState";

function ollama(partial: Partial<OllamaStatus> = {}): OllamaStatus {
  return {
    address: "http://127.0.0.1:11434",
    state: "ready",
    version: "0.13.0",
    models: [{ name: "qwen3:8b", sizeBytes: 1, parameterSize: null, quantization: null }],
    loadedModels: [],
    unloadTimes: [],
    message: null,
    ...partial,
  };
}

describe("modelState", () => {
  it("is asleep until Ollama has a model in memory, then ready", () => {
    expect(modelState(null, IDLE)).toBe("asleep");
    expect(modelState(ollama({ state: "unreachable", models: [] }), IDLE)).toBe("asleep");
    expect(modelState(ollama(), IDLE)).toBe("asleep");
    expect(modelState(ollama({ loadedModels: ["qwen3:8b"] }), IDLE)).toBe("ready");
  });

  it("is a fault when Ollama answers with an error", () => {
    expect(modelState(ollama({ state: "error", models: [] }), IDLE)).toBe("fault");
  });

  it("wakes while a local model loads, then thinks and speaks", () => {
    const asleep = ollama();
    expect(modelState(asleep, { phase: "thinking", cloud: false })).toBe("waking");
    expect(modelState(ollama({ loadedModels: ["qwen3:8b"] }), { phase: "thinking", cloud: false })).toBe("thinking");
    expect(modelState(asleep, { phase: "thinking", cloud: true })).toBe("thinking");
    expect(modelState(asleep, { phase: "speaking", cloud: false })).toBe("speaking");
  });

  it("lights the Field more as the model does more", () => {
    expect(fieldEnergy("asleep")).toBeLessThan(fieldEnergy("ready"));
    expect(fieldEnergy("ready")).toBeLessThan(fieldEnergy("thinking"));
    expect(fieldEnergy("thinking")).toBeLessThan(fieldEnergy("speaking"));
  });

  it("describes the state in words", () => {
    expect(stateWord("asleep", null)).toBe("checking");
    expect(stateWord("asleep", ollama({ state: "unreachable", models: [] }))).toBe("not running");
    expect(stateWord("asleep", ollama({ models: [] }))).toBe("no models");
    expect(stateWord("ready", ollama({ loadedModels: ["qwen3:8b"] }))).toBe("ready");
  });
});

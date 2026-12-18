import { useState } from "react";

import { api, toUiError, type OllamaStatus } from "../api/client";
import { fileSize } from "../chat/format";

/**
 * "Models" on Home (v1.2.3): what Ollama has installed, which models are in
 * memory now, a button to load one before you need it, so the first reply
 * does not wait, and (v1.2.5) one to unload it and free the memory now.
 * Neither sends a message or uses the cloud.
 */
export function ModelShelf({ ollama, onChanged }: { ollama: OllamaStatus | null; onChanged: () => void }) {
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<{ model: string; action: "loaded" | "unloaded"; message: string } | null>(null);

  async function change(model: string, action: "load" | "unload") {
    setError(null);
    setLoading((s) => new Set(s).add(model));
    try {
      await (action === "load" ? api.loadModel(model) : api.unloadModel(model));
    } catch (e) {
      setError({ model, action: action === "load" ? "loaded" : "unloaded", message: toUiError(e).message });
    } finally {
      setLoading((s) => {
        const next = new Set(s);
        next.delete(model);
        return next;
      });
      onChanged();
    }
  }

  const ready = ollama?.state === "ready";
  const loaded = new Set(ollama?.loadedModels ?? []);
  return (
    <section className="shelf" aria-labelledby="shelf-title">
      <h2 id="shelf-title" className="tab-title">
        Models on this PC
      </h2>
      {!ollama && <p className="recent-empty">Checking Ollama…</p>}
      {ollama && !ready && <p className="recent-empty">{ollama.message ?? "Ollama is not running."}</p>}
      {ready && ollama.models.length === 0 && (
        <p className="recent-empty">Ollama has no models yet. Install one with “ollama pull”.</p>
      )}
      {ready && ollama.models.length > 0 && (
        <ul className="shelf-list">
          {ollama.models.map((m) => {
            const isLoaded = loaded.has(m.name);
            const busy = loading.has(m.name);
            const facts = [m.parameterSize, m.quantization, fileSize(m.sizeBytes)].filter(Boolean).join(" · ");
            return (
              <li key={m.name} className="shelf-row" data-loaded={isLoaded || undefined}>
                <span className="shelf-name mono">{m.name}</span>
                <span className="shelf-facts mono">{facts}</span>
                {isLoaded ? (
                  <span className="shelf-actions">
                    <span className="slant-tag slant-tag-local">
                      <span>In memory</span>
                    </span>
                    <button
                      type="button"
                      className="shelf-load shelf-unload"
                      disabled={busy}
                      aria-label={`Unload ${m.name} from memory`}
                      onClick={() => void change(m.name, "unload")}
                    >
                      {busy ? "Unloading…" : "Unload"}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="shelf-load"
                    disabled={busy}
                    aria-label={`Load ${m.name} into memory`}
                    onClick={() => void change(m.name, "load")}
                  >
                    {busy ? "Loading…" : "Load"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p className="notice-error" role="alert">
          {error.model} could not be {error.action}: {error.message}
        </p>
      )}
      {ready && <p className="week-foot mono hint">A loaded model answers at once. Ollama unloads it after a while; Unload frees its memory now.</p>}
    </section>
  );
}

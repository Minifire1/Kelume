import type { OllamaStatus } from "../api/client";
import { SECTIONS, type SectionId } from "./sections";

interface Props {
  section: SectionId;
  ollama: OllamaStatus | null;
  /** The model new conversations start with. */
  defaultModel: string | null;
  onSearch: () => void;
}

/**
 * The top bar: where you are, the Ctrl+K search, and the local model chip.
 * A ruler runs along its lower edge, continuing the rail's mark cell.
 */
export function TopBar({ section, ollama, defaultModel, onSearch }: Props) {
  const label = SECTIONS.find((s) => s.id === section)?.label ?? "";
  return (
    <header className="topbar">
      <span className="slant-tag topbar-crumb" aria-hidden="true">
        <span>{label}</span>
      </span>
      <button type="button" className="topbar-search" aria-keyshortcuts="Control+K" onClick={onSearch}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="m20 20-4.5-4.5" />
        </svg>
        <span>Search notes</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      <LocalModelChip ollama={ollama} defaultModel={defaultModel} />
    </header>
  );
}

/** What the local engine is doing, in words: only facts OMNIA knows. */
function LocalModelChip({ ollama, defaultModel }: Pick<Props, "ollama" | "defaultModel">) {
  const installed = ollama?.state === "ready" ? ollama.models.map((m) => m.name) : [];
  const model = defaultModel && installed.includes(defaultModel) ? defaultModel : installed[0];
  const state = !ollama
    ? "checking"
    : ollama.state === "ready"
      ? model
        ? "ready"
        : "no models"
      : ollama.state === "unreachable"
        ? "not running"
        : "not answering";
  return (
    <p className="model-chip" data-state={ollama?.state ?? "checking"}>
      <span className="visually-hidden">Local model: </span>
      <span className="model-chip-led" aria-hidden="true" />
      <span className="model-chip-name mono">{model ?? "Ollama"}</span>
      <span className="slant-tag slant-tag-local" aria-hidden="true">
        <span>Local</span>
      </span>
      <span className="model-chip-state mono">{state}</span>
    </p>
  );
}

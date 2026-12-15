import type { OllamaStatus } from "../api/client";
import { NucleusView } from "../living/Nucleus";
import type { ModelState } from "../living/nucleusDraw";
import { stateWord } from "../living/modelState";
import { SECTIONS, type SectionId } from "./sections";

interface Props {
  section: SectionId;
  ollama: OllamaStatus | null;
  state: ModelState;
  /** A cloud reply is being written: the chip says so. */
  cloud: boolean;
  /** The model new conversations start with. */
  defaultModel: string | null;
  onSearch: () => void;
}

/**
 * The top bar: where you are, the Ctrl+K search, and the local model chip.
 * A ruler runs along its lower edge, continuing the rail's mark cell.
 */
export function TopBar({ section, ollama, state, cloud, defaultModel, onSearch }: Props) {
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
      <ModelChip ollama={ollama} state={state} cloud={cloud} defaultModel={defaultModel} />
    </header>
  );
}

/** What the model is doing, in words: only facts Kelume knows. */
function ModelChip({ ollama, state, cloud, defaultModel }: Pick<Props, "ollama" | "state" | "cloud" | "defaultModel">) {
  const installed = ollama?.state === "ready" ? ollama.models.map((m) => m.name) : [];
  const model = defaultModel && installed.includes(defaultModel) ? defaultModel : installed[0];
  return (
    <p className="model-chip" data-state={ollama?.state ?? "checking"}>
      <span className="visually-hidden">{cloud ? "Cloud model" : "Local model"}: </span>
      <NucleusView state={state} cloud={cloud} size={22} />
      <span className="model-chip-name mono">{cloud ? "Claude" : (model ?? "Ollama")}</span>
      <span className={cloud ? "slant-tag slant-tag-cloud" : "slant-tag slant-tag-local"} aria-hidden="true">
        <span>{cloud ? "Cloud" : "Local"}</span>
      </span>
      <span className="model-chip-state mono">{stateWord(state, ollama)}</span>
    </p>
  );
}

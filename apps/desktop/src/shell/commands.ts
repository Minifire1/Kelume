/**
 * A command in the Ctrl+K palette (v1.2.3). App builds the list, since the
 * commands act on its state; the palette only finds and runs them.
 */
export interface Command {
  id: string;
  label: string;
  /** Other words people may type for it ("preferences" for Settings). */
  keywords?: string[];
  /** Shown beside it, as in the cheat sheet: "Ctrl+1". */
  shortcut?: string;
  run: () => void;
}

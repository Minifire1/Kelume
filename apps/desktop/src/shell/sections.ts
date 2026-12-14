export type SectionId = "chat" | "notes" | "settings";

export interface SectionDef {
  id: SectionId;
  label: string;
  /** Digit used with Ctrl to jump to the section. */
  key: string;
  /** A second key with Ctrl that opens it too (Ctrl+, for Settings, as in most desktop apps). */
  alias?: string;
}

export const SECTIONS: readonly SectionDef[] = [
  { id: "chat", label: "Chat", key: "1" },
  { id: "notes", label: "Notes", key: "2" },
  { id: "settings", label: "Settings", key: "3", alias: "," },
];

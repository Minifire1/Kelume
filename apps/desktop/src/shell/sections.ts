export type SectionId = "home" | "chat" | "notes" | "settings";

export interface SectionDef {
  id: SectionId;
  label: string;
  /** Key used with Ctrl to jump to the section: a digit, or a letter for Home. */
  key: string;
  /** A second key with Ctrl that opens it too (Ctrl+, for Settings, as in most desktop apps). */
  alias?: string;
}

export const SECTIONS: readonly SectionDef[] = [
  { id: "home", label: "Home", key: "h" },
  { id: "chat", label: "Chat", key: "1" },
  { id: "notes", label: "Notes", key: "2" },
  { id: "settings", label: "Settings", key: "3", alias: "," },
];

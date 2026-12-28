import { SECTIONS } from "./sections";

/**
 * Every keyboard shortcut in Kelume, as the cheat sheet (Ctrl+/) lists them
 * (v1.2.3). The handlers live with the screens they act on; this list is
 * what people read, so add a line here with every new shortcut.
 */
export interface Shortcut {
  /** Keys as shown, one entry per alternative: ["Ctrl+3", "Ctrl+,"]. */
  keys: string[];
  does: string;
}

export interface ShortcutGroup {
  title: string;
  shortcuts: Shortcut[];
}

const sectionKeys = SECTIONS.map((s) => ({
  keys: [s.key, s.alias].filter((k): k is string => Boolean(k)).map((k) => `Ctrl+${k.toUpperCase()}`),
  does: `Go to ${s.label}`,
}));

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "Anywhere",
    shortcuts: [
      { keys: ["Ctrl+K"], does: "Search notes and run any command" },
      { keys: ["Ctrl+O"], does: "Jump to a chat or note by name" },
      { keys: ["Ctrl+/", "F1"], does: "Show these shortcuts" },
      ...sectionKeys,
      { keys: ["Ctrl+wheel", "Ctrl+=", "Ctrl+−"], does: "Zoom in or out" },
      { keys: ["Ctrl+0"], does: "Reset zoom" },
      { keys: ["Esc"], does: "Close a dialog or palette" },
      { keys: ["Ctrl+Z"], does: "Undo moving to the trash, while its notice shows" },
      { keys: ["Ctrl+click", "Shift+click"], does: "Pick several chats or notes, or a run of them" },
      { keys: ["#tag"], does: "At the end of a message or note title: tags it" },
    ],
  },
  {
    title: "Chat",
    shortcuts: [
      { keys: ["Ctrl+N"], does: "New chat" },
      { keys: ["Ctrl+F"], does: "Find in this chat" },
      { keys: ["Enter"], does: "Send the message" },
      { keys: ["Shift+Enter"], does: "New line in the message" },
      { keys: ["Esc"], does: "Stop the reply being written" },
    ],
  },
  {
    title: "Notes",
    shortcuts: [
      { keys: ["Ctrl+N"], does: "New note" },
      { keys: ["Ctrl+S"], does: "Save now" },
      { keys: ["[["], does: "Link to another note" },
      { keys: ["Ctrl+click"], does: "Open a link, or create the note it names" },
    ],
  },
];

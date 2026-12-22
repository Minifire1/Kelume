import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Conversation } from "../api/client";
import { renamed } from "../organize/rename";
import { fakeCore, note } from "../test/fakeCore";

const stamp = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const chat = (id: string, title: string, minutesAgo: number, extra: object = {}) => ({
  conversation: {
    id,
    title,
    provider: "ollama",
    model: "qwen3:8b",
    createdAt: stamp(minutesAgo),
    updatedAt: stamp(minutesAgo),
    ...extra,
  } as Conversation,
  messages: [],
});
const folder = { id: "f1", parentId: null, name: "Trip", createdAt: stamp(9), notes: 0, folders: 0 };

async function select(names: RegExp[]) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Select" }));
  for (const name of names) await user.click(screen.getByRole("checkbox", { name }));
  return { user, bar: within(screen.getByRole("toolbar", { name: "Work on the selection" })) };
}

describe("v1.3.5 duplicate notes", () => {
  const copies = () =>
    fakeCore({
      notes: [
        note({ id: "n1", title: "Plan", body: "pack the charger", updatedAt: stamp(1) }),
        note({ id: "n2", title: "Plan copy", body: "pack the charger", updatedAt: stamp(5) }),
        note({ id: "n3", title: "Other", body: "something else" }),
      ],
    });

  it("merges a copy into the note that is kept, and Undo brings it back", async () => {
    const core = copies();
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: "Duplicates" }));
    expect(await screen.findByRole("radio", { name: "Keep Plan" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "What would be added" }));
    expect(await screen.findByText(/Nothing new in/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Merge 2 notes" }));
    expect(await screen.findByText("No two notes are alike enough to merge.")).toBeInTheDocument();
    const trashed = () => core.notes().find((n) => n.id === "n2")?.trashedAt;
    expect(trashed()).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(trashed()).toBeNull();
    });
    expect(await screen.findByRole("radio", { name: "Keep Plan" })).toBeInTheDocument();
  });

  it("opens from Ctrl+K", async () => {
    copies();
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    await screen.findByRole("heading", { name: "Recent notes" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "duplicate");
    await user.click(await screen.findByRole("option", { name: /Find duplicate notes/ }));
    expect(await screen.findByRole("heading", { name: "Duplicates" })).toBeInTheDocument();
    // Asking for the trash from there leaves the duplicates.
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "notes trash");
    await user.click(await screen.findByRole("option", { name: /Open the notes trash/ }));
    expect(screen.queryByRole("heading", { name: "Duplicates" })).not.toBeInTheDocument();
  });
});

describe("v1.3.5 chats in note folders", () => {
  it("files a chat from its menu, shows it under the folder and opens it", async () => {
    const core = fakeCore({ conversations: [chat("a", "Hotels", 1)], folders: [folder] });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("list", { name: "Conversations" });
    await user.click(screen.getByRole("button", { name: /Organize this chat/ }));
    await screen.findByRole("option", { name: "Trip" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Note folder" }), "Trip");
    await waitFor(() => {
      expect(core.labelsOf("chat", "a").folder).toBe("f1");
    });
    await user.keyboard("{Control>}2{/Control}");
    const inside = within(await screen.findByRole("list", { name: "Chats in Trip" }));
    await user.click(inside.getByRole("button", { name: /^chat ?Hotels/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "Hotels" })).toBeInTheDocument();
  });

  it("takes a chat out of its folder", async () => {
    const core = fakeCore({
      conversations: [chat("a", "Hotels", 1)],
      folders: [folder],
      labels: [{ kind: "chat", id: "a", pinnedAt: null, color: null, tags: [], folder: "f1" }],
    });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: "Take Hotels out of Trip" }));
    await waitFor(() => {
      expect(screen.queryByRole("list", { name: "Chats in Trip" })).not.toBeInTheDocument();
    });
    expect(core.labelsOf("chat", "a").folder).toBeNull();
    expect(core.conversationIds()).toContain("a");
  });
});

describe("v1.3.5 bulk rename and retag", () => {
  it("works out new titles for each rule", () => {
    const items = [
      { id: "a", title: "Draft one" },
      { id: "b", title: "Two" },
    ];
    expect(renamed(items, { mode: "prefix", text: "2027 " }).map((i) => i.title)).toEqual(["2027 Draft one", "2027 Two"]);
    expect(renamed(items, { mode: "replace", find: "Draft", text: "$&" })).toEqual([{ id: "a", title: "$& one" }]);
    expect(renamed(items, { mode: "number", text: "Trip" }).map((i) => i.title)).toEqual(["Trip 1", "Trip 2"]);
    expect(renamed(items, { mode: "suffix", text: "" })).toEqual([]);
  });

  it("renames the picked notes and Undo puts the titles back", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "One" }), note({ id: "n2", title: "Two" })] });
    render(<App initialSection="notes" />);
    const { user, bar } = await select([/One/, /Two/]);
    await user.click(bar.getByRole("button", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: "Text to add" }), "Trip ");
    await user.click(screen.getByRole("button", { name: "Rename 2" }));
    const titles = () => core.notes().map((n) => n.title).sort();
    await waitFor(() => {
      expect(titles()).toEqual(["Trip One", "Trip Two"]);
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(titles()).toEqual(["One", "Two"]);
    });
  });

  it("shows the new title in the open note, and keeps edits not saved yet", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "One" }), note({ id: "n2", title: "Two" })] });
    render(<App initialSection="notes" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /One/ }));
    const title = await screen.findByRole("textbox", { name: "Note title" });
    const { bar } = await select([/One/, /Two/]);
    await user.click(bar.getByRole("button", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: "Text to add" }), "Trip ");
    await user.click(screen.getByRole("button", { name: "Rename 2" }));
    await waitFor(() => {
      expect(title).toHaveValue("Trip One");
    });
    // Typing, then Undo before the pause that saves: the typed title stays.
    await user.type(title, " mine");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(core.notes().find((n) => n.id === "n1")?.title).toBe("One");
    });
    expect(await screen.findByRole("button", { name: /keep both/i }, { timeout: 3000 })).toBeInTheDocument();
    expect(title).toHaveValue("Trip One mine");
  });

  it("replaces every tag on the selection with one", async () => {
    const core = fakeCore({
      notes: [note({ id: "n1", title: "One" })],
      labels: [{ kind: "note", id: "n1", pinnedAt: null, color: null, tags: ["old", "older"] }],
    });
    render(<App initialSection="notes" />);
    const { user, bar } = await select([/One/]);
    await user.click(bar.getByRole("button", { name: "Tag" }));
    await user.type(screen.getByRole("combobox", { name: /Tag to add/ }), "new");
    await user.click(screen.getByRole("button", { name: "Replace all" }));
    await waitFor(() => {
      expect(core.labelsOf("note", "n1").tags).toEqual(["new"]);
    });
  });
});

describe("v1.3.5 recently deleted", () => {
  const trashedNote = () => note({ id: "n1", title: "Lost list", trashedAt: stamp(2) });

  it("restores and opens from Ctrl+K", async () => {
    const core = fakeCore({ notes: [trashedNote()] });
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    await screen.findByRole("heading", { name: /Recent notes|Start/ }).catch(() => undefined);
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "lost");
    expect(await screen.findByText(/^No command or note matches “lost” · Enter restores/)).toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Restore note ?Lost list/i }));
    await waitFor(() => {
      expect(core.notes()[0]?.trashedAt).toBeNull();
    });
    expect(await screen.findByRole("textbox", { name: "Note title" })).toHaveValue("Lost list");
  });

  it("restores a chat from Ctrl+O, listed after everything else", async () => {
    const core = fakeCore({
      conversations: [chat("a", "Kept", 1), chat("b", "Gone", 3, { trashedAt: stamp(1) })],
    });
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    await user.keyboard("{Control>}o{/Control}");
    const dialog = within(await screen.findByRole("dialog", { name: /Go to a chat or note/i }));
    const gone = await dialog.findByRole("option", { name: /Gone/ });
    expect(dialog.getAllByRole("option").at(-1)).toBe(gone);
    await user.click(gone);
    expect(await screen.findByRole("heading", { level: 1, name: "Gone" })).toBeInTheDocument();
    await user.keyboard("{Control>}o{/Control}");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Gone/ })).not.toHaveTextContent(/deleted/);
    });
    expect(core.conversationIds()).toContain("b");
  });
});

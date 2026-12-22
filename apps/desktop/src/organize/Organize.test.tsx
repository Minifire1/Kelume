import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, message, note } from "../test/fakeCore";
import { NO_FILTER, organize } from "./labels";

const at = (min: number) => new Date(Date.UTC(2026, 11, 18, 10, min)).toISOString();
const chat = (id: string, title: string, min: number) => ({
  conversation: { id, title, provider: "ollama", model: "qwen3:8b", createdAt: at(min), updatedAt: at(min) },
  messages: [message({ conversationId: id, role: "user", content: "Hi" })],
});

async function openChat() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("list", { name: "Conversations" });
  return user;
}

describe("organize (pure)", () => {
  const label = (id: string, extra: object) => ({ kind: "chat" as const, id, pinnedAt: null, color: null, tags: [], group: null, archivedAt: null, folder: null, ...extra });
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const byId = new Map([
    ["a", label("a", { tags: ["Work"], group: null, archivedAt: null, folder: null })],
    ["b", label("b", { pinnedAt: "2026-12-18T10:00:00Z", color: "green" })],
    ["c", label("c", { pinnedAt: "2026-12-18T11:00:00Z", tags: ["work"], group: null, archivedAt: null, folder: null })],
  ]);
  const get = (_kind: "chat" | "note", id: string) => byId.get(id) ?? null;

  it("puts the most recently pinned first and leaves the rest in order", () => {
    const { pinned, rest } = organize(items, "chat", get, NO_FILTER);
    expect(pinned.map((i) => i.id)).toEqual(["c", "b"]);
    expect(rest.map((i) => i.id)).toEqual(["a"]);
  });

  it("filters by tag without regard to case, and by color", () => {
    expect(organize(items, "chat", get, { tag: "WORK", color: null }).pinned.map((i) => i.id)).toEqual(["c"]);
    const byColor = organize(items, "chat", get, { tag: null, color: "green" });
    expect([byColor.pinned.map((i) => i.id), byColor.rest]).toEqual([["b"], []]);
  });
});

describe("pinning, color marks and tags in the chat list", () => {
  it("pins a chat to the top, marks it and tags it, then filters by the tag", async () => {
    const core = fakeCore({ conversations: [chat("c1", "Trip to Lisbon", 5), chat("c2", "Rust lifetimes", 9)] });
    const user = await openChat();
    const list = () => within(screen.getByRole("list", { name: "Conversations" }));
    expect(list().getAllByRole("button", { name: /Rust|Lisbon/ }).map((b) => b.textContent)).toEqual([
      expect.stringContaining("Rust lifetimes"),
      expect.stringContaining("Trip to Lisbon"),
    ]);
    expect(screen.queryByRole("group", { name: "Filter chats" })).not.toBeInTheDocument();

    const menus = screen.getAllByRole("button", { name: "Organize this chat" });
    expect(menus[1]).toHaveAccessibleDescription(/Trip to Lisbon/);
    await user.click(menus[1] as HTMLElement);
    const panel = within(screen.getByRole("dialog", { name: "Organize chat Trip to Lisbon" }));
    await user.click(panel.getByRole("button", { name: "Green" }));
    await user.type(panel.getByRole("combobox", { name: "Add a tag" }), "#Road trip{Enter}");

    expect(await panel.findByRole("button", { name: "Remove tag Road-trip" })).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Green" })).toHaveAttribute("aria-pressed", "true");
    // Pinning moves the row into the Pinned group, so the panel closes.
    await user.click(panel.getByRole("button", { name: "Pin to top" }));
    expect(core.calls).toContainEqual({ cmd: "set_tags", args: { kind: "chat", id: "c1", tags: ["#Road trip"] } });

    // Pinned group first, with its color mark and tag shown on the row.
    const pinned = within(await screen.findByRole("list", { name: "Pinned conversations" }));
    expect(pinned.getByRole("button", { name: /Trip to Lisbon/ })).toHaveTextContent("#Road-trip");
    expect(pinned.getByRole("img", { name: "Green mark" })).toBeInTheDocument();

    expect(screen.queryByRole("dialog", { name: /Organize chat/ })).not.toBeInTheDocument();

    const filterBar = within(screen.getByRole("group", { name: "Filter chats" }));
    await user.selectOptions(filterBar.getByRole("combobox", { name: "Show chats with tag" }), "Road-trip");
    expect(screen.queryByRole("button", { name: /Rust lifetimes/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Trip to Lisbon/ })).toBeInTheDocument();
    await user.click(filterBar.getByRole("button", { name: "clear" }));
    expect(screen.getByRole("button", { name: /Rust lifetimes/ })).toBeInTheDocument();
  });

  it("says so when a bad tag is refused and writes nothing", async () => {
    const core = fakeCore({ conversations: [chat("c1", "Trip", 5)] });
    const user = await openChat();
    await user.click(screen.getByRole("button", { name: "Organize this chat" }));
    await user.type(screen.getByRole("combobox", { name: "Add a tag" }), "a/b{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/letters, digits/);
    expect(core.calls.find((c) => c.cmd === "labels")).toBeDefined();
    expect(screen.queryByRole("button", { name: /Remove tag/ })).not.toBeInTheDocument();
  });
});

describe("notes", () => {
  it("pins a note out of its folder, and a filter shows a flat list of matches", async () => {
    fakeCore({
      folders: [{ id: "f1", parentId: null, name: "Projects", createdAt: at(0), notes: 1, folders: 0 }],
      notes: [
        note({ id: "n1", title: "Roadmap", folderId: "f1", updatedAt: at(3) }),
        note({ id: "n2", title: "Groceries", updatedAt: at(2) }),
      ],
      labels: [{ kind: "note", id: "n1", pinnedAt: at(8), color: "blue", tags: ["plan"], group: null, archivedAt: null, folder: null }],
    });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await screen.findByRole("heading", { level: 1, name: "Notes" });

    const pinned = within(await screen.findByRole("list", { name: "Pinned notes" }));
    expect(pinned.getByRole("button", { name: /Roadmap/ })).toBeInTheDocument();
    const folder = within(screen.getByRole("region", { name: "Folder Projects" }));
    expect(folder.queryByRole("button", { name: /Roadmap/ })).not.toBeInTheDocument();
    expect(folder.queryByText("Empty")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Show notes with tag" }), "plan");
    expect(screen.queryByRole("button", { name: /Groceries/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Folder Projects" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "clear" }));
    expect(screen.getByRole("button", { name: /Groceries/ })).toBeInTheDocument();
  });
});

describe("Settings › Tags", () => {
  it("renames a tag onto another to join them, and deletes one without touching the notes", async () => {
    const core = fakeCore({
      notes: [note({ id: "n1", title: "A" }), note({ id: "n2", title: "B" })],
      labels: [
        { kind: "note", id: "n1", pinnedAt: null, color: null, tags: ["idea"], group: null, archivedAt: null, folder: null },
        { kind: "note", id: "n2", pinnedAt: null, color: null, tags: ["ideas", "later"], group: null, archivedAt: null, folder: null },
      ],
    });
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    const tags = within(await screen.findByRole("list", { name: "Tags" }));
    expect(tags.getByText("#later")).toBeInTheDocument();

    await user.click(tags.getByRole("button", { name: "Rename tag idea" }));
    const field = tags.getByRole("textbox", { name: "New name for tag idea" });
    await user.clear(field);
    await user.type(field, "Ideas{Enter}");
    await waitFor(() => {
      expect(screen.queryByText("#idea")).not.toBeInTheDocument();
    });
    expect(tags.getByText(/2 notes/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete tag later" }));
    expect(core.calls.some((c) => c.cmd === "delete_tag")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Delete tag" }));
    await waitFor(() => {
      expect(screen.queryByText("#later")).not.toBeInTheDocument();
    });
    expect(core.calls.some((c) => c.cmd === "delete_note")).toBe(false);
  });
});

describe("Ctrl+O", () => {
  it("lists pinned items first and finds an item by its tag", async () => {
    fakeCore({
      conversations: [chat("c1", "Old chat", 1)],
      notes: [note({ id: "n1", title: "Recipe", updatedAt: at(2) }), note({ id: "n2", title: "Pinned thing", updatedAt: at(0) })],
      labels: [
        { kind: "note", id: "n2", pinnedAt: at(9), color: null, tags: [], group: null, archivedAt: null, folder: null },
        { kind: "note", id: "n1", pinnedAt: null, color: null, tags: ["dinner"], group: null, archivedAt: null, folder: null },
      ],
    });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("list", { name: "Conversations" });
    await user.keyboard("{Control>}o{/Control}");
    const options = within(await screen.findByRole("listbox", { name: "Chats and notes" })).getAllByRole("option");
    expect(options[0]).toHaveTextContent("Pinned thing");
    await user.type(screen.getByRole("combobox", { name: "Go to a chat or note" }), "#dinner");
    await waitFor(() => {
      expect(within(screen.getByRole("listbox", { name: "Chats and notes" })).getAllByRole("option")).toHaveLength(1);
    });
    expect(screen.getByRole("option", { name: /Recipe/ })).toBeInTheDocument();
  });
});

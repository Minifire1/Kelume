import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Conversation } from "../api/client";
import { splitQuickTags } from "../organize/quickTag";
import { fakeCore, note } from "../test/fakeCore";

const stamp = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const chat = (id: string, title: string, minutesAgo: number): { conversation: Conversation; messages: [] } => ({
  conversation: {
    id,
    title,
    provider: "ollama",
    model: "qwen3:8b",
    createdAt: stamp(minutesAgo),
    updatedAt: stamp(minutesAgo),
  },
  messages: [],
});
const label = (id: string, extra: object) => ({
  kind: "chat" as const,
  id,
  pinnedAt: null,
  color: null,
  tags: [],
  group: null,
  archivedAt: null,
  ...extra,
});

async function openChat() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("textbox", { name: "Message" });
  return user;
}

describe("v1.3.3 quick tag", () => {
  it("takes #tags from the end of the text only", () => {
    expect(splitQuickTags("Plan the route #trip #Car")).toEqual({ text: "Plan the route", tags: ["trip", "Car"] });
    expect(splitQuickTags("Fix bug #42")).toEqual({ text: "Fix bug #42", tags: [] });
    expect(splitQuickTags("#work is busy today")).toEqual({ text: "#work is busy today", tags: [] });
    expect(splitQuickTags("#work")).toEqual({ text: "#work", tags: [] });
    expect(splitQuickTags("a #x #X")).toEqual({ text: "a", tags: ["x"] });
    expect(splitQuickTags("Compile this\n```c\n#include <x>\n#endif")).toEqual({
      text: "Compile this\n```c\n#include <x>\n#endif",
      tags: [],
    });
    expect(splitQuickTags("Look\n```\ncode\n```\nthanks #code-review")).toEqual({
      text: "Look\n```\ncode\n```\nthanks",
      tags: ["code-review"],
    });
    expect(splitQuickTags("# Heading")).toEqual({ text: "# Heading", tags: [] });
  });

  it("tags a new chat from its first message and does not send the tags", async () => {
    const core = fakeCore();
    core.script({ kind: "reply", content: ["Sure."] });
    const user = await openChat();
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /model/i })).toHaveValue("qwen3:8b");
    });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Plan the route #trip");
    expect(screen.getByText(/Tags this chat/)).toHaveTextContent("Tags this chat#trip· not sent");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(core.calls.find((c) => c.cmd === "send_message")?.args).toMatchObject({ text: "Plan the route" });
    });
    await waitFor(() => {
      expect(core.calls.find((c) => c.cmd === "tag_items")?.args).toMatchObject({ kind: "chat", add: ["trip"] });
    });
    const id = core.conversationIds()[0] ?? "";
    await waitFor(() => {
      expect(core.labelsOf("chat", id).tags).toEqual(["trip"]);
    });
  });

  it("tags a note from its title when Enter is pressed", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "Groceries" })] });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: /Groceries/ }));
    const title = await screen.findByRole("textbox", { name: "Note title" });
    await user.type(title, " #home");
    expect(document.querySelector(".note-quick-tags")).toHaveTextContent("Enter adds#homeas a tag");
    await user.keyboard("{Enter}");
    expect(title).toHaveValue("Groceries");
    await waitFor(() => {
      expect(core.labelsOf("note", "n1").tags).toEqual(["home"]);
    });
  });
});

describe("v1.3.3 each list remembers its view", () => {
  it("opens the chat list sorted as it was left, and saves a change", async () => {
    const core = fakeCore({
      conversations: [chat("a", "Zebra", 1), chat("b", "Apple", 2)],
      listViews: { chats: JSON.stringify({ view: { sort: "title", range: "any", model: "" } }) },
    });
    await openChat();
    const list = within(await screen.findByRole("list", { name: "Conversations" }));
    await waitFor(() => {
      expect(list.getAllByRole("button", { name: /Zebra|Apple/ }).map((b) => b.textContent)).toEqual([
        expect.stringContaining("Apple"),
        expect.stringContaining("Zebra"),
      ]);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Sort and filter/ }));
    await user.selectOptions(screen.getByRole("combobox", { name: /Sort/ }), "Newest first");
    await waitFor(() => {
      expect(JSON.parse(core.listView("chats") ?? "{}")).toMatchObject({ view: { sort: "recent" } });
    });
  });

  it("ignores a saved view it cannot read", async () => {
    fakeCore({ conversations: [chat("a", "Zebra", 1)], listViews: { chats: '{"view":{"sort":"sideways"},"closed":7}' } });
    await openChat();
    expect(await screen.findByRole("button", { name: /Zebra/ })).toBeInTheDocument();
  });

  it("keeps a notes folder folded", async () => {
    const core = fakeCore({
      folders: [{ id: "f1", parentId: null, name: "Projects", createdAt: stamp(9), notes: 1, folders: 0 }],
      notes: [note({ id: "n1", title: "Roadmap", folderId: "f1" })],
    });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: "Fold folder Projects" }));
    expect(screen.queryByRole("button", { name: /Roadmap/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(JSON.parse(core.listView("notes") ?? "{}")).toMatchObject({ closed: ["f1"] });
    });
  });
});

describe("v1.3.3 chat groups", () => {
  it("shows chats under their group, folds it, and moves a chat into a new group", async () => {
    const core = fakeCore({
      conversations: [chat("a", "Hotels", 1), chat("b", "Trains", 2), chat("c", "Rust", 3)],
      groups: [{ id: "g1", name: "Lisbon trip" }],
      labels: [label("a", { group: "g1" })],
    });
    const user = await openChat();
    const group = within(await screen.findByRole("region", { name: "Group Lisbon trip" }));
    expect(await group.findByRole("button", { name: /Hotels/ })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Conversations" })).queryByRole("button", { name: /Hotels/ })).toBeNull();

    await user.click(group.getByRole("button", { name: "Fold group Lisbon trip" }));
    expect(screen.queryByRole("button", { name: /Hotels/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(JSON.parse(core.listView("chats") ?? "{}")).toMatchObject({ closed: ["g1"] });
    });
    await user.click(screen.getByRole("button", { name: "Open group Lisbon trip" }));

    const rust = screen.getByRole("button", { name: /Rust/ }).closest("li") as HTMLElement;
    await user.click(within(rust).getByRole("button", { name: "Organize this chat" }));
    const panel = within(screen.getByRole("dialog", { name: "Organize chat Rust" }));
    await user.selectOptions(panel.getByRole("combobox", { name: "Chat group" }), "New group…");
    await user.type(panel.getByRole("textbox", { name: "New group name" }), "Code{Enter}");
    expect(await screen.findByRole("region", { name: "Group Code" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Group Code" })).getByRole("button", { name: /Rust/ })).toBeInTheDocument();
  });

  it("deleting a group asks first and keeps its chats", async () => {
    const core = fakeCore({
      conversations: [chat("a", "Hotels", 1)],
      groups: [{ id: "g1", name: "Trip" }],
      labels: [label("a", { group: "g1" })],
    });
    const user = await openChat();
    await user.click(await screen.findByRole("button", { name: "Delete group Trip" }));
    expect(screen.getByText(/Its 1 chat stays, out of any group/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete group" }));
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Group Trip" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Hotels/ })).toBeInTheDocument();
    expect(core.labelsOf("chat", "a").group).toBeNull();
  });

  it("moves picked chats into a group from the selection bar", async () => {
    const core = fakeCore({
      conversations: [chat("a", "One", 1), chat("b", "Two", 2)],
      groups: [{ id: "g1", name: "Work" }],
    });
    const user = await openChat();
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: /One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Two/ }));
    const bar = within(screen.getByRole("toolbar", { name: "Work on the selection" }));
    await user.click(bar.getByRole("button", { name: "Group" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Group for 2 conversations" }), "Work");
    expect(await screen.findByText("Moved 2 conversations to Work.")).toBeInTheDocument();
    expect(core.labelsOf("chat", "b").group).toBe("g1");
  });
});

describe("v1.3.3 tag colors", () => {
  it("colors a tag in Settings and shows its mark in the chat list", async () => {
    fakeCore({ conversations: [chat("a", "Hotels", 1)], labels: [label("a", { tags: ["trip"] })] });
    const user = userEvent.setup();
    const view = render(<App initialSection="settings" />);
    const colors = within(await screen.findByRole("group", { name: "Color of tag trip" }));
    await user.click(colors.getByRole("button", { name: "Orange" }));
    await waitFor(() => {
      expect(colors.getByRole("button", { name: "Orange" })).toHaveAttribute("aria-pressed", "true");
    });
    view.unmount();
    render(<App initialSection="chat" />);
    const row = await screen.findByRole("button", { name: /Hotels/ });
    expect(await within(row).findByRole("img", { name: "Orange tag" })).toBeInTheDocument();
  });
});

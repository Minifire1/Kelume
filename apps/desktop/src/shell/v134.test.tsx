import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Conversation } from "../api/client";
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
const label = (kind: "chat" | "note", id: string, extra: object) => ({
  kind,
  id,
  pinnedAt: null,
  color: null,
  tags: [],
  group: null,
  archivedAt: null,
  folder: null,
  ...extra,
});
const menuOf = (title: RegExp) => {
  const row = screen.getByRole("button", { name: title }).closest("li") as HTMLElement;
  return within(row).getByRole("button", { name: /Organize this/ });
};

async function openChat() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("textbox", { name: "Message" });
  await screen.findByRole("list", { name: "Conversations" });
  return user;
}

describe("v1.3.4 archive", () => {
  it("archives a chat out of the list and brings it back from Archived", async () => {
    const core = fakeCore({ conversations: [chat("a", "Old project", 5), chat("b", "Today", 1)] });
    const user = await openChat();
    await user.click(menuOf(/Old project/));
    await user.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Old project/ })).not.toBeInTheDocument();
    });
    expect(core.labelsOf("chat", "a").archivedAt).not.toBeNull();
    expect(core.conversationIds()).toContain("a");

    await user.click(screen.getByRole("button", { name: /^Archived/ }));
    expect(screen.getByRole("heading", { name: "Archived chats" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Today/ })).not.toBeInTheDocument();
    await user.click(menuOf(/Old project/));
    await user.click(screen.getByRole("button", { name: "Take out of the archive" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: /Old project/ })).toBeInTheDocument();
    expect(core.labelsOf("chat", "a").archivedAt).toBeNull();
  });

  it("keeps archived notes off Home and out of Ctrl+O until a name is typed", async () => {
    fakeCore({
      notes: [note({ id: "n1", title: "Hidden away" }), note({ id: "n2", title: "Visible" })],
      labels: [label("note", "n1", { archivedAt: stamp(3) })],
    });
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    const recent = await screen.findByRole("heading", { name: "Recent notes" });
    const box = within(recent.parentElement as HTMLElement);
    expect(await box.findByRole("button", { name: /Visible/ })).toBeInTheDocument();
    expect(box.queryByRole("button", { name: /Hidden away/ })).not.toBeInTheDocument();

    await user.keyboard("{Control>}o{/Control}");
    const dialog = within(await screen.findByRole("dialog", { name: /Go to a chat or note/i }));
    await dialog.findByRole("option", { name: /Visible/ });
    expect(dialog.queryByRole("option", { name: /Hidden away/ })).not.toBeInTheDocument();
    await user.type(dialog.getByRole("combobox", { name: "Go to a chat or note" }), "hidden");
    expect(await dialog.findByRole("option", { name: /Hidden away/ })).toHaveTextContent(/archived/);
  });

  it("archives picked notes from the selection bar", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "One" }), note({ id: "n2", title: "Two" })] });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: /One/ }));
    await user.click(within(screen.getByRole("toolbar", { name: "Work on the selection" })).getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(core.labelsOf("note", "n1").archivedAt).not.toBeNull();
    });
    expect(screen.getByRole("button", { name: /^Archived/ })).toHaveTextContent("1");
  });
});

describe("v1.3.4 smart lists", () => {
  it("saves the filter in use as a smart list and shows it again later", async () => {
    fakeCore({
      conversations: [chat("a", "Hotels", 1), chat("b", "Rust", 2)],
      labels: [label("chat", "a", { tags: ["trip"] })],
    });
    const user = await openChat();
    const filters = within(screen.getByRole("group", { name: "Filter chats" }));
    await user.selectOptions(filters.getByRole("combobox", { name: "Show chats with tag" }), "trip");
    const smart = within(screen.getByRole("group", { name: "Smart lists of chats" }));
    await user.click(smart.getByRole("button", { name: "Save as smart list" }));
    await user.type(smart.getByRole("textbox", { name: "Smart list name" }), "Travel{Enter}");
    expect(await smart.findByRole("button", { name: "Travel" })).toHaveAttribute("aria-pressed", "true");

    await user.click(smart.getByRole("button", { name: "Travel" }));
    expect(screen.getByRole("button", { name: /Rust/ })).toBeInTheDocument();
    await user.click(smart.getByRole("button", { name: "Travel" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Rust/ })).not.toBeInTheDocument();
    });
  });

  it("Ctrl+K opens a smart list", async () => {
    fakeCore({
      notes: [note({ id: "n1", title: "Bread" }), note({ id: "n2", title: "Taxes" })],
      labels: [label("note", "n1", { tags: ["cooking"] })],
      smartLists: [{ id: "s1", kind: "note", name: "Kitchen", filter: JSON.stringify({ tag: "cooking", color: null }) }],
    });
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    await screen.findByRole("heading", { name: "Recent notes" });
    await user.keyboard("{Control>}k{/Control}");
    await user.keyboard("kitchen");
    await user.click(await screen.findByRole("option", { name: /Smart list: Kitchen/ }));
    expect(await screen.findByRole("button", { name: /Bread/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Taxes/ })).not.toBeInTheDocument();
    });
  });
});

describe("v1.3.4 favorites strip", () => {
  it("shows pinned chats and notes on Home and opens them", async () => {
    fakeCore({
      conversations: [chat("a", "Weekly plan", 1)],
      notes: [note({ id: "n1", title: "Reading list" })],
      labels: [label("chat", "a", { pinnedAt: stamp(2) }), label("note", "n1", { pinnedAt: stamp(1) })],
    });
    const user = userEvent.setup();
    render(<App initialSection="home" />);
    const strip = within(await screen.findByRole("navigation", { name: "Pinned" }));
    expect(strip.getAllByRole("button").map((b) => b.textContent)).toEqual(["NoteReading list", "ChatWeekly plan"]);
    await user.click(strip.getByRole("button", { name: /Weekly plan/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Weekly plan" })).toBeInTheDocument();
  });
});

describe("v1.3.4 tag ideas", () => {
  it("asks the local model, and adds only the idea that is accepted", async () => {
    const core = fakeCore({ conversations: [chat("a", "Hotels", 1)], tagIdeas: ["travel", "lisbon"] });
    const user = await openChat();
    await user.click(menuOf(/Hotels/));
    await user.click(screen.getByRole("button", { name: "Suggest tags" }));
    await user.click(await screen.findByRole("button", { name: "Add suggested tag lisbon" }));
    await waitFor(() => {
      expect(core.labelsOf("chat", "a").tags).toEqual(["lisbon"]);
    });
    expect(screen.queryByRole("button", { name: "Add suggested tag lisbon" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "ignore" }));
    expect(screen.queryByRole("button", { name: "Add suggested tag travel" })).not.toBeInTheDocument();
    expect(core.audit().some((e) => e.action === "provider.send")).toBe(true);
  });
});

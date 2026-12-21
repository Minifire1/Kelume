import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Conversation } from "../api/client";
import { deletesIn } from "../organize/retention";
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
const chats = () => within(screen.getByRole("list", { name: "Conversations" }));
const bar = () => within(screen.getByRole("toolbar", { name: "Work on the selection" }));

async function openChat() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("list", { name: "Conversations" });
  return user;
}

describe("v1.3.2 working on many chats at once", () => {
  it("picks chats, a run with Shift, and tags them together", async () => {
    fakeCore({ conversations: [chat("a", "Alpha", 1), chat("b", "Bravo", 2), chat("c", "Charlie", 3)] });
    const user = await openChat();
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(chats().getByRole("checkbox", { name: /Alpha/ }));
    await user.keyboard("{Shift>}");
    await user.click(chats().getByRole("checkbox", { name: /Charlie/ }));
    await user.keyboard("{/Shift}");
    expect(chats().getAllByRole("checkbox", { checked: true })).toHaveLength(3);
    expect(bar().getByText("3 selected")).toBeInTheDocument();
    await user.click(chats().getByRole("checkbox", { name: /Bravo/ }));
    expect(bar().getByText("2 selected")).toBeInTheDocument();

    await user.click(bar().getByRole("button", { name: "Tag" }));
    await user.type(screen.getByRole("combobox", { name: "Tag to add to 2 conversations" }), "#trip{Enter}");
    expect(await screen.findByText("Tagged 2 conversations.")).toBeInTheDocument();
    expect(chats().getAllByText("#trip")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Take #trip off the selection" }));
    await waitFor(() => {
      expect(chats().queryByText("#trip")).not.toBeInTheDocument();
    });
    await user.click(bar().getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("toolbar", { name: "Work on the selection" })).not.toBeInTheDocument();
    expect(chats().getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
  });

  it("exports the selection after one approval", async () => {
    fakeCore({ conversations: [chat("a", "Alpha", 1), chat("b", "Bravo", 2)] });
    const user = await openChat();
    // Ctrl+click starts picking too.
    await user.keyboard("{Control>}");
    await user.click(chats().getByRole("button", { name: /Alpha/ }));
    await user.keyboard("{/Control}");
    await user.click(bar().getByRole("button", { name: "All" }));
    await user.click(bar().getByRole("button", { name: "Export" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/Save 2 conversations as Markdown files/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Allow once" }));
    expect(await screen.findByText(/2 conversations saved to .*chats-/)).toBeInTheDocument();
  });

  it("moves the selection to the trash, undoes it, and restores from the trash", async () => {
    const core = fakeCore({ conversations: [chat("a", "Alpha", 1), chat("b", "Bravo", 2), chat("c", "Charlie", 3)] });
    const user = await openChat();
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(chats().getByRole("checkbox", { name: /Alpha/ }));
    await user.click(chats().getByRole("checkbox", { name: /Bravo/ }));
    await user.click(bar().getByRole("button", { name: "Move to trash" }));

    // Nothing asked; they leave the list and Undo shows.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(chats().queryByRole("button", { name: /Alpha/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("status")).toHaveTextContent("2 conversations moved to the trash");
    expect(screen.getByRole("button", { name: /^Trash/ })).toHaveTextContent("2");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await chats().findByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(core.audit().filter((e) => e.action === "conversation.trash")).toHaveLength(4);

    // Into the trash again, then back one by one from there.
    await user.click(chats().getByRole("button", { name: /Charlie/ }));
    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    await user.click(screen.getByRole("button", { name: /^Trash/ }));
    const trash = within(await screen.findByRole("list", { name: "Conversations in the trash" }));
    expect(trash.getByText(/Deleted for good in \d+ days/)).toBeInTheDocument();
    expect(screen.getByText(/deleted for good 30 days after/)).toBeInTheDocument();
    await user.click(trash.getByRole("button", { name: "Restore Charlie" }));
    expect(await screen.findByText(/The trash is empty/)).toBeInTheDocument();
    expect(chats().getByRole("button", { name: /Charlie/ })).toBeInTheDocument();
  });

  it("Ctrl+Z undoes the last move to the trash, and Ctrl+K opens the trash", async () => {
    fakeCore({ conversations: [chat("a", "Alpha", 1)] });
    const user = await openChat();
    await user.click(chats().getByRole("button", { name: /Alpha/ }));
    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    await screen.findByText("“Alpha” moved to the trash");
    await user.click(document.body);
    await user.keyboard("{Control>}z{/Control}");
    expect(await chats().findByRole("button", { name: /Alpha/ })).toBeInTheDocument();

    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "chat trash");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("heading", { level: 2, name: "Trash" })).toBeInTheDocument();
  });
});

describe("v1.3.2 working on many notes at once", () => {
  it("moves picked notes to the trash with Undo", async () => {
    const core = fakeCore({
      notes: [note({ id: "n1", title: "One" }), note({ id: "n2", title: "Two" }), note({ id: "n3", title: "Three" })],
    });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    const notes = () => within(screen.getByRole("list", { name: "Notes" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(notes().getByRole("checkbox", { name: /One/ }));
    await user.click(notes().getByRole("checkbox", { name: /Two/ }));
    await user.click(bar().getByRole("button", { name: "Move to trash" }));
    await waitFor(() => {
      expect(core.notes().filter((n) => n.trashedAt !== null)).toHaveLength(2);
    });
    expect(screen.getByRole("status")).toHaveTextContent("2 notes moved to the trash");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(notes().getAllByRole("button", { name: /One|Two|Three/ })).toHaveLength(3);
    });
  });

  it("Escape leaves picking", async () => {
    fakeCore({ notes: [note({ id: "n1", title: "One" })] });
    const user = userEvent.setup();
    render(<App initialSection="notes" />);
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: /One/ }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("checkbox", { name: /One/ })).not.toBeInTheDocument();
  });
});

describe("v1.3.2 trash days", () => {
  it("counts 30 days from when an item went in, or from the upgrade if that is later", () => {
    const retention = { days: 30, countsFrom: "2026-12-01T00:00:00.000Z" };
    const now = new Date("2026-12-21T12:00:00.000Z");
    expect(deletesIn("2026-12-20T12:00:00.000Z", retention, now)).toBe("Deleted for good in 29 days");
    expect(deletesIn("2025-01-01T00:00:00.000Z", retention, now)).toBe("Deleted for good in 10 days");
    expect(deletesIn("2026-11-22T13:00:00.000Z", retention, now)).toBe("Deleted for good in 10 days");
    expect(deletesIn("2026-11-20T00:00:00.000Z", { ...retention, countsFrom: "2026-01-01T00:00:00.000Z" }, now)).toBe(
      "Deleted for good today",
    );
  });
});

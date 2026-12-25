import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Conversation, Message } from "../api/client";
import { fakeCore, note } from "../test/fakeCore";

const created = "2026-12-09T09:00:00Z";
const conversation: Conversation = {
  id: "c1",
  title: "Lisbon",
  provider: "ollama",
  model: "qwen3:8b",
  createdAt: created,
  updatedAt: created,
};
const message: Message = {
  id: "m1",
  conversationId: "c1",
  role: "user",
  content: "Plan the trip",
  thinking: null,
  status: "complete",
  provider: null,
  model: null,
  routeReason: null,
  usage: null,
  errorCode: null,
  errorMessage: null,
  evalCount: null,
  evalDurationMs: null,
  cutOff: false,
  createdAt: created,
  attachments: [],
};

async function start(options: Parameters<typeof fakeCore>[0]) {
  const core = fakeCore({ conversations: [{ conversation, messages: [message] }], lastConversation: "c1", ...options });
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { name: "Lisbon" });
  await screen.findByText("Plan the trip");
  return { core, user };
}

const panel = () => screen.findByRole("complementary", { name: "Note beside the chat" });

describe("a note beside the chat", () => {
  it("is picked, edited and saved while the chat stays open", async () => {
    const { core, user } = await start({ notes: [note({ id: "n1", title: "Packing", body: "Socks" })] });
    await user.click(screen.getByRole("button", { name: "Note beside" }));
    await user.click(await within(await panel()).findByRole("button", { name: /Packing/ }));
    const title = await within(await panel()).findByRole("textbox", { name: "Note title" });
    await user.type(title, " list");
    expect(screen.getByRole("heading", { name: "Lisbon" })).toBeInTheDocument();
    // Leaving Chat closes the editor, which saves; Notes then shows the same text.
    await user.click(screen.getByRole("button", { name: /^Notes/ }));
    await waitFor(() => {
      expect(core.calls.some((c) => c.cmd === "save_note" && c.args.title === "Packing list")).toBe(true);
    });
    expect(screen.queryByRole("complementary", { name: "Note beside the chat" })).not.toBeInTheDocument();
    // Back in Chat it is still there.
    await user.click(screen.getByRole("button", { name: /^Chat/ }));
    expect(await within(await panel()).findByDisplayValue("Packing list")).toBeInTheDocument();
    await user.click(within(await panel()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary", { name: "Note beside the chat" })).not.toBeInTheDocument();
  });

  it("can be opened from a note, and makes a new one from the picker", async () => {
    const { user } = await start({ notes: [note({ id: "n1", title: "Packing", body: "Socks" })] });
    await user.click(screen.getByRole("button", { name: /^Notes/ }));
    await user.click(await screen.findByRole("button", { name: /Packing/ }));
    await user.click(await screen.findByRole("button", { name: "Beside chat" }));
    expect(await within(await panel()).findByDisplayValue("Packing")).toBeInTheDocument();
    await user.click(within(await panel()).getByRole("button", { name: "Other note" }));
    await user.type(within(await panel()).getByRole("searchbox"), "Tickets");
    await user.click(within(await panel()).getByRole("button", { name: "New note “Tickets”" }));
    expect(await within(await panel()).findByDisplayValue("Tickets")).toBeInTheDocument();
  });

  it("reads a note again when it is picked again, and offers to undo a move to the trash", async () => {
    const { user } = await start({ notes: [note({ id: "n1", title: "Packing", body: "Socks" })] });
    const pick = async () => user.click(await within(await panel()).findByRole("button", { name: /Packing/ }));
    await user.click(screen.getByRole("button", { name: "Note beside" }));
    await pick();
    await user.type(await within(await panel()).findByRole("textbox", { name: "Note title" }), " list");
    await user.click(within(await panel()).getByRole("button", { name: "Other note" }));
    await pick();
    expect(await within(await panel()).findByDisplayValue("Packing list")).toBeInTheDocument();
    await user.click(within(await panel()).getByRole("button", { name: "Move to trash" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await within(await panel()).findByRole("button", { name: /Packing list/ })).toBeInTheDocument();
  });

  it("widens and narrows with the arrow keys", async () => {
    const { user } = await start({});
    await user.click(screen.getByRole("button", { name: "Note beside" }));
    const edge = within(await panel()).getByRole("separator", { name: "Width of the note" });
    edge.focus();
    await user.keyboard("{ArrowLeft}");
    expect(edge).toHaveAttribute("aria-valuenow", "472");
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
    expect(edge).toHaveAttribute("aria-valuenow", "340");
  });
});

describe("summarize to a note", () => {
  it("writes the note and opens it beside the chat", async () => {
    const { user } = await start({});
    await user.click(screen.getByRole("button", { name: "Summarize to note" }));
    expect(await within(await panel()).findByDisplayValue("Summary: Lisbon")).toBeInTheDocument();
  });

  it("can be stopped, and then makes no note", async () => {
    const { core, user } = await start({ holdSummary: true });
    await user.click(screen.getByRole("button", { name: "Summarize to note" }));
    expect(screen.getByRole("button", { name: "Summarize to note" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Stop summary" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Summarize to note" })).toBeEnabled();
    });
    expect(core.calls.some((c) => c.cmd === "stop_summary")).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Note beside the chat" })).not.toBeInTheDocument();
  });
});

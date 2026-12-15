// v1.1.3: rich replies (tables, checklists, highlighted code), the badge
// saying where a reply ran, titles that keep a typed name, and searching
// other chats when the user asks.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, message } from "../test/fakeCore";

async function openApp() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { level: 1, name: "New conversation" });
  await waitFor(() => {
    expect(screen.getByRole("combobox")).toHaveValue("qwen3:8b");
  });
  return user;
}

function transcript() {
  return within(screen.getByRole("list", { name: "Messages" }));
}

const now = new Date().toISOString();
const louvre = {
  conversation: {
    id: "paris",
    title: "Paris trip",
    provider: "ollama",
    model: "qwen3:8b",
    createdAt: now,
    updatedAt: now,
  },
  messages: [
    message({ conversationId: "paris", role: "user", content: "Louvre tickets?" }),
    message({ conversationId: "paris", role: "assistant", content: "Book the Louvre for Tuesday morning." }),
  ],
};

describe("replies", () => {
  it("render tables, checklists and highlighted code with a copy button", async () => {
    const core = fakeCore();
    core.script({
      kind: "reply",
      content: [
        "| Day | Plan |\n| --- | ---: |\n| Mon | Louvre |\n\n",
        "- [x] Book flights\n- [ ] Pack\n\n",
        "```rust\nfn main() { let n = 42; }\n```\n",
      ],
    });
    const user = await openApp();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Plan it{Enter}");

    const table = await transcript().findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Day" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "Louvre" })).toHaveStyle({ textAlign: "right" });
    expect(screen.getByRole("region", { name: "Table" })).toContainElement(table);

    const boxes = transcript().getAllByRole("checkbox");
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, false]);
    expect(boxes[0]).toBeDisabled();

    const code = transcript().getByText("fn", { selector: ".hljs-keyword" });
    expect(code.closest(".md-code")).toHaveTextContent(/^rust/);
    expect(transcript().getByText("42", { selector: ".hljs-number" })).toBeInTheDocument();
    await user.click(transcript().getByRole("button", { name: "Copy the rust code" }));
    expect(await navigator.clipboard.readText()).toBe("fn main() { let n = 42; }");
    expect(transcript().getByRole("button", { name: "Copy the rust code" })).toHaveTextContent("Copied");
  });

  it("say which model wrote each reply and whether it ran locally or in the cloud", async () => {
    fakeCore({
      conversations: [
        {
          conversation: { ...louvre.conversation, id: "mixed", title: "Mixed" },
          messages: [
            message({ conversationId: "mixed", role: "user", content: "Hi" }),
            message({ conversationId: "mixed", role: "assistant", content: "Local hello" }),
            message({ conversationId: "mixed", role: "user", content: "Again" }),
            message({
              conversationId: "mixed",
              role: "assistant",
              content: "Cloud hello",
              model: "claude-sonnet-5-5",
              provider: "anthropic",
            }),
            message({ conversationId: "mixed", role: "assistant", content: "Old reply", provider: null }),
          ],
        },
      ],
    });
    const user = await openApp();
    await user.click(screen.getByRole("button", { name: /Mixed/ }));
    const replies = (await transcript().findAllByRole("listitem")).filter((li) => li.classList.contains("turn-assistant"));
    const gutter = (li: HTMLElement) => within(li.querySelector(".turn-who") as HTMLElement);
    expect(gutter(replies[0] as HTMLElement).getByText("qwen3:8b")).toBeInTheDocument();
    expect(gutter(replies[0] as HTMLElement).getByText("Local")).toHaveAttribute("title", expect.stringMatching(/on this PC/));
    expect(gutter(replies[1] as HTMLElement).getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(gutter(replies[1] as HTMLElement).getByText("Cloud")).toHaveAttribute("title", "Written in the cloud by Anthropic.");
    expect(gutter(replies[2] as HTMLElement).getByText("Local")).toBeInTheDocument();
  });

  it("never replace a title the user typed", async () => {
    const core = fakeCore();
    const user = await openApp();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "First{Enter}");
    await screen.findByRole("heading", { level: 1, name: "First" });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Conversation title" });
    await user.clear(field);
    await user.type(field, "My title{Enter}");
    await screen.findByRole("heading", { level: 1, name: "My title" });

    core.nameNext("Something else");
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Second{Enter}");
    await waitFor(() => {
      expect(transcript().getAllByText("Hello from the fake core.")).toHaveLength(2);
    });
    expect(screen.getByRole("heading", { level: 1, name: "My title" })).toBeInTheDocument();
  });
});

describe("searching other chats", () => {
  it("is asked for per message, sends what it finds and links the chats it used", async () => {
    const core = fakeCore({ conversations: [louvre] });
    const user = await openApp();
    const toggle = screen.getByRole("button", { name: "Search my chats" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Searches your other chats first/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "When is the Louvre?{Enter}");

    const sent = await transcript().findByRole("list", { name: "Sent with this message" });
    expect(within(sent).getByText("Chat")).toBeInTheDocument();
    expect(within(sent).getByText("excerpt")).toBeInTheDocument();
    const send = core.calls.find((c) => c.cmd === "send_message");
    expect(send?.args.searchChats).toBe(true);
    expect(core.audit().filter((e) => e.action === "chat.share").map((e) => e.resource)).toEqual(["paris"]);
    // One message at a time: the next one does not search.
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(within(sent).getByRole("button", { name: "Paris trip" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Paris trip" })).toBeInTheDocument();
    expect(await transcript().findByText("Book the Louvre for Tuesday morning.")).toBeInTheDocument();
  });

  it("keeps the draft and says so when nothing matches", async () => {
    const core = fakeCore({ conversations: [louvre] });
    const user = await openApp();
    await user.click(screen.getByRole("button", { name: "Search my chats" }));
    const box = screen.getByRole("textbox", { name: "Message" });
    await user.type(box, "quantum chromodynamics{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(/None of your other chats match this message/);
    expect(box).toHaveValue("quantum chromodynamics");
    expect(screen.getByRole("button", { name: "Search my chats" })).toHaveAttribute("aria-pressed", "true");
    expect(core.conversationIds()).toEqual(["paris"]);
  });

  it("shows the excerpts on the consent screen before anything goes to Claude", async () => {
    const core = fakeCore({ cloud: { keySaved: true, capCents: 500 }, conversations: [louvre] });
    const user = await openApp();
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Claude Sonnet 5.5" })).toBeEnabled();
    });
    await user.selectOptions(screen.getByRole("combobox"), "cloud claude-sonnet-5-5");
    await user.click(screen.getByRole("button", { name: "Search my chats" }));
    expect(screen.getByText(/you see what was found before anything is sent/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Message" }), "When is the Louvre?{Enter}");

    const dialog = within(await screen.findByRole("dialog", { name: "Send to Claude Sonnet 5.5?" }));
    expect(dialog.getByText(/With excerpts of your chat “Paris trip”, found by searching on this PC/)).toBeInTheDocument();
    expect(dialog.getAllByText(/<chat title="Paris trip">/).length).toBeGreaterThan(0);
    expect(core.sentBodies()).toEqual([]);
    expect(core.audit().some((e) => e.action === "chat.share")).toBe(false);

    await user.click(dialog.getByRole("button", { name: "Allow once" }));
    expect(await transcript().findByText("Hello from the fake core.")).toBeInTheDocument();
    expect(core.sentBodies()[0]).toContain('<chat title=\\"Paris trip\\">');
  });
});

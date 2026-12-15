import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, message, note, readyStatus, UNREACHABLE } from "../test/fakeCore";

const at = new Date().toISOString();

function chat(id: string, title: string) {
  return {
    conversation: { id, title, provider: "ollama", model: "qwen3:8b", createdAt: at, updatedAt: at, titleByUser: true },
    messages: [
      message({ conversationId: id, role: "user", content: "hi" }),
      message({ conversationId: id, role: "assistant", content: "hello", status: "complete", provider: "ollama" }),
    ],
  };
}

async function openHome(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await screen.findByRole("heading", { name: "New conversation" });
  await user.click(screen.getByRole("button", { name: /Home/ }));
  return screen.findByRole("heading", { level: 1, name: /What are we working on/ });
}

describe("Home", () => {
  it("shows real facts on the dial: models in memory, today's replies, cloud off", async () => {
    fakeCore({ conversations: [chat("a", "Garden plan")], status: readyStatus(["qwen3:8b", "llama3.2:3b"]) });
    const user = userEvent.setup();
    await openHome(user);

    const callouts = within(screen.getByRole("region", { name: /What are we working on/ }));
    expect(await callouts.findByText("1 of 2 loaded")).toBeInTheDocument();
    expect(await callouts.findByText("1 active hour")).toBeInTheDocument();
    expect(callouts.getByText("1 reply")).toBeInTheDocument();
    expect(callouts.getByText("Cloud is off")).toBeInTheDocument();
    expect(callouts.getByText("READY")).toBeInTheDocument();
  });

  it("says when Ollama is not running", async () => {
    fakeCore({ status: UNREACHABLE });
    await openHome(userEvent.setup());
    expect(await screen.findByText("Ollama not running")).toBeInTheDocument();
    expect(screen.getByText("ASLEEP")).toBeInTheDocument();
    expect(screen.getByText("No replies yet")).toBeInTheDocument();
  });

  it("lists recent chats and notes, and opens them", async () => {
    fakeCore({
      conversations: [chat("a", "Garden plan")],
      notes: [note({ title: "Balcony layout" })],
    });
    const user = userEvent.setup();
    await openHome(user);

    await user.click(await screen.findByRole("button", { name: /Balcony layout/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Notes" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Home/ }));
    await user.click(await screen.findByRole("button", { name: /Continue last chat/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Garden plan" })).toBeInTheDocument();
  });

  it("starts a new chat and opens with Ctrl+H", async () => {
    fakeCore({ conversations: [chat("a", "Garden plan")] });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.keyboard("{Control>}h{/Control}");
    const heading = await screen.findByRole("heading", { level: 1, name: /What are we working on/ });
    expect(heading).toHaveFocus();

    await user.click(screen.getByRole("button", { name: /New chat/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "New conversation" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Chat/ })).toHaveAttribute("aria-current", "page");
    });
  });

  it("leaves the dial unlit for models that are installed but asleep", async () => {
    fakeCore({ status: { ...readyStatus(["qwen3:8b"]), loadedModels: [] } });
    await openHome(userEvent.setup());
    expect(await screen.findByText("0 of 1 loaded")).toBeInTheDocument();
    expect(document.querySelectorAll(".dial-model-lit")).toHaveLength(0);
  });
});

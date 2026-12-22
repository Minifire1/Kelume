import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

describe("Command palette (Ctrl+K)", () => {
  it("lists commands before anything is typed and runs one with Enter", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox", { name: "Search notes and commands" });
    expect(screen.getByRole("option", { name: /Go to Settings/ })).toBeInTheDocument();
    await user.type(box, "settings");
    expect(screen.getByRole("option", { name: /Go to Settings/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search notes and commands" })).not.toBeInTheDocument();
  });

  it("finds a command by another word for it", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "preferences");
    expect(await screen.findByRole("option", { name: /Go to Settings/ })).toBeInTheDocument();
  });

  it("makes a new note from the palette", async () => {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "new note");
    await user.click(await screen.findByRole("option", { name: /New note/ }));

    expect(await screen.findByRole("textbox", { name: "Note title" })).toBeInTheDocument();
    expect(core.calls.filter((c) => c.cmd === "create_note")).toHaveLength(1);
  });

  it("changes zoom from the palette", async () => {
    const core = fakeCore({ zoom: 100 });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "zoom in");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(core.calls.some((c) => c.cmd === "set_zoom" && c.args.zoom === 110)).toBe(true);
    });
  });

  it("closes with the same keys", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("combobox", { name: "Search notes and commands" });
    await user.keyboard("{Control>}k{/Control}");
    expect(screen.queryByRole("combobox", { name: "Search notes and commands" })).not.toBeInTheDocument();
  });
});

describe("Quick switcher (Ctrl+O)", () => {
  it("jumps to a chat or a note by name", async () => {
    fakeCore({
      conversations: [chat("a", "Garden plan")],
      notes: [note({ id: "n1", title: "Balcony layout" })],
    });
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    await user.keyboard("{Control>}o{/Control}");
    const box = await screen.findByRole("combobox", { name: "Go to a chat or note" });
    expect(await screen.findByRole("option", { name: /Garden plan/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Balcony layout/ })).toBeInTheDocument();

    await user.type(box, "balc");
    expect(screen.queryByRole("option", { name: /Garden plan/ })).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("textbox", { name: "Note title" })).toHaveValue("Balcony layout");

    await user.keyboard("{Control>}o{/Control}");
    await user.click(await screen.findByRole("option", { name: /Garden plan/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Garden plan" })).toBeInTheDocument();
  });

  it("says when nothing has that name", async () => {
    fakeCore({ conversations: [chat("a", "Garden plan")] });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}o{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Go to a chat or note" }), "zebra");
    expect(await screen.findByText(/No chat or note is called/)).toBeInTheDocument();
  });
});

describe("Shortcut sheet (F1)", () => {
  it("lists the shortcuts and closes with Escape", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.keyboard("{F1}");
    const sheet = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(sheet).getByText("Jump to a chat or note by name")).toBeInTheDocument();
    expect(within(sheet).getByText("Ctrl+O")).toBeInTheDocument();
    expect(within(sheet).getByText("Go to Settings")).toBeInTheDocument();

    fireEvent(sheet, new Event("cancel", { cancelable: true })); // what Escape sends
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument();
    });
  });

  it("opens from the palette too", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "shortcuts");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });
});

describe("Home: This week and the model shelf", () => {
  async function openHome() {
    render(<App />);
    return screen.findByRole("heading", { level: 1, name: /What are we working on/ });
  }

  it("counts this week's replies, chats and notes from real data", async () => {
    fakeCore({
      conversations: [chat("a", "Garden plan")],
      notes: [note({ id: "n1", title: "Balcony layout" })],
    });
    await openHome();
    const week = within(await screen.findByRole("region", { name: "This week" }));
    const table = week.getByRole("table");
    // One chat and one note were made today; the fake core has no reply times.
    const chats = within(table).getByRole("row", { name: /^Chats/ });
    expect(within(chats).getAllByRole("cell").at(-1)).toHaveTextContent("1");
    const notes = within(table).getByRole("row", { name: /^Notes/ });
    expect(within(notes).getAllByRole("cell").at(-1)).toHaveTextContent("1");
    expect(within(table).getByRole("columnheader", { name: "Today" })).toBeInTheDocument();
  });

  it("says when the week is quiet", async () => {
    fakeCore();
    await openHome();
    expect(await screen.findByText(/A quiet week so far/)).toBeInTheDocument();
  });

  it("lists installed models and loads one on request", async () => {
    const core = fakeCore({ status: readyStatus(["qwen3:8b", "llama3.2:3b"]) });
    const user = userEvent.setup();
    await openHome();
    const shelf = within(await screen.findByRole("region", { name: "Models on this PC" }));
    expect(shelf.getByText("qwen3:8b")).toBeInTheDocument();
    expect(shelf.getByText("In memory")).toBeInTheDocument();
    expect(shelf.queryByRole("button", { name: "Load qwen3:8b into memory" })).not.toBeInTheDocument();

    await user.click(shelf.getByRole("button", { name: "Load llama3.2:3b into memory" }));
    await waitFor(() => {
      expect(core.calls).toContainEqual({ cmd: "load_model", args: { model: "llama3.2:3b" } });
    });
  });

  it("shows why a model could not be loaded", async () => {
    const core = fakeCore({ status: readyStatus(["qwen3:8b", "llama3.2:3b"]) });
    const user = userEvent.setup();
    await openHome();
    const shelf = within(await screen.findByRole("region", { name: "Models on this PC" }));
    // Ollama stops between the status check and the click.
    core.setStatus({
      ...readyStatus(["qwen3:8b", "llama3.2:3b"]),
      state: "unreachable",
      message: "Ollama is not running.",
    });
    await user.click(shelf.getByRole("button", { name: "Load llama3.2:3b into memory" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "llama3.2:3b could not be loaded: Ollama is not running.",
    );
  });

  it("explains an Ollama that is not running", async () => {
    fakeCore({ status: UNREACHABLE });
    await openHome();
    const shelf = within(await screen.findByRole("region", { name: "Models on this PC" }));
    expect(await shelf.findByText(/Ollama is not running/)).toBeInTheDocument();
  });
});

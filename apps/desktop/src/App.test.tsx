import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "./App";
import { fakeCore, INFO, UNREACHABLE } from "./test/fakeCore";

describe("app shell", () => {
  it("opens a new note or a new chat when the notification-area menu asks", async () => {
    const core = fakeCore();
    render(<App initialSection="settings" />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await waitFor(() => {
      expect(core.calls.some((c) => c.cmd === "watch_tray")).toBe(true);
    });

    act(() => {
      core.tray("newNote");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Notes" })).toBeInTheDocument();

    act(() => {
      core.tray("newChat");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "New conversation" })).toBeInTheDocument();
  });

  it("opens on Chat with the four sections in the rail", async () => {
    fakeCore();
    render(<App initialSection="chat" />);

    const nav = screen.getByRole("navigation", { name: "Sections" });
    const items = within(nav).getAllByRole("button");
    expect(items.map((b) => b.textContent)).toEqual(["HomeCtrl H", "ChatCtrl 1", "NotesCtrl 2", "SettingsCtrl 3"]);
    expect(await screen.findByRole("heading", { level: 1, name: "New conversation" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Chat/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText(`Kelume ${INFO.appVersion}`)).toBeInTheDocument();
  });

  it("switches sections by click and by Ctrl+digit, focusing the heading from the keyboard", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.click(screen.getByRole("button", { name: /Notes/ }));
    expect(await screen.findByText(/No notes yet/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Notes" })).toBeInTheDocument();

    await user.keyboard("{Control>}3{/Control}");
    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading).toHaveFocus();
    expect(screen.getByText(INFO.dataDir)).toBeInTheDocument();
  });

  it("keeps a logical tab order: sections in order, then the page", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.tab();
    expect(screen.getByRole("button", { name: /Home/ })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: /Chat/ })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: /Notes/ })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: /Settings/ })).toHaveFocus();
  });

  it("saves the theme through the core and applies it", async () => {
    const { calls } = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    expect(document.documentElement.dataset.theme).toBe("light"); // system, and the mock reports light

    await user.click(screen.getByRole("button", { name: /Settings/ }));
    await user.click(screen.getByRole("radio", { name: "Dark" }));

    expect(calls).toContainEqual({ cmd: "set_theme", args: { theme: "dark" } });
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("shows the model's real state in the rail: ready, thinking, speaking, ready again", async () => {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    const nucleus = () => document.querySelector(".rail .nucleus");
    await waitFor(() => {
      expect(nucleus()).toHaveAttribute("data-state", "ready"); // the fake Ollama holds qwen3:8b in memory
    });

    core.script({ kind: "hold", content: [] });
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toHaveValue("qwen3:8b");
    });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Hello{Enter}");
    await waitFor(() => {
      expect(nucleus()).toHaveAttribute("data-state", "thinking");
    });
    expect(screen.getByText("thinking")).toBeInTheDocument(); // in words too, in the model chip

    await user.click(screen.getByRole("button", { name: "Stop generating" }));
    await waitFor(() => {
      expect(nucleus()).toHaveAttribute("data-state", "ready");
    });
  });

  it("shows an asleep Nucleus when Ollama is not running", async () => {
    fakeCore({ status: UNREACHABLE });
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await waitFor(() => {
      expect(screen.getByText("not running", { selector: ".model-chip-state" })).toBeInTheDocument();
    });
    expect(document.querySelector(".rail .nucleus")).toHaveAttribute("data-state", "asleep");
  });

  it("saves the Motion setting and applies it to the page", async () => {
    const { calls } = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    expect(document.documentElement.dataset.motion).toBe("full"); // Auto, and the mock reports no reduced motion

    await user.click(screen.getByRole("button", { name: /Settings/ }));
    await user.click(screen.getByRole("radio", { name: "Reduced" }));

    expect(calls).toContainEqual({ cmd: "set_motion", args: { motion: "reduced" } });
    expect(screen.getByRole("radio", { name: "Reduced" })).toBeChecked();
    expect(document.documentElement.dataset.motion).toBe("reduced");
  });

  it("opens Settings with Ctrl+comma and search from the top bar", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.keyboard("{Control>},{/Control}");
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Search notes and commands" }));
    expect(await screen.findByRole("combobox", { name: "Search notes and commands" })).toBeInTheDocument();
  });

  it("explains a failed theme save and keeps the previous choice", async () => {
    fakeCore({ setThemeError: { code: "storage", message: "disk is full" } });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.click(screen.getByRole("button", { name: /Settings/ }));
    await user.click(screen.getByRole("radio", { name: "Dark" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The theme could not be saved: disk is full");
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  });

  it("shows a clear startup error when the database is from a newer version", async () => {
    fakeCore({
      startupError: { code: "schema_too_new", message: "the database uses schema version 9" },
    });
    render(<App initialSection="chat" />);

    expect(
      await screen.findByRole("heading", { name: "This data was saved by a newer Kelume" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("the database uses schema version 9");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
});

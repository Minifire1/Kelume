import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, message } from "../test/fakeCore";
import { stepZoom } from "./view";

const now = "2026-12-15T10:00:00.000Z";
const chat = (id: string, title: string) => ({
  id,
  title,
  provider: "ollama",
  model: "qwen3:8b",
  createdAt: now,
  updatedAt: now,
});

describe("stepZoom", () => {
  it("moves one step and stops at the ends", () => {
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(200, 1)).toBe(200);
    expect(stepZoom(50, -1)).toBe(50);
  });
  it("starts from between steps", () => {
    expect(stepZoom(105, 1)).toBe(110);
    expect(stepZoom(105, -1)).toBe(100);
  });
});

describe("text size", () => {
  it("is applied from the saved setting and changed in Settings > Appearance", async () => {
    const core = fakeCore({ textSize: "large" });
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await waitFor(() => { expect(document.documentElement.dataset.textSize).toBe("large"); });

    await user.click(screen.getByRole("radio", { name: "Larger" }));
    await waitFor(() => { expect(document.documentElement.dataset.textSize).toBe("larger"); });
    expect(core.audit().some((e) => e.resource === "ui.text_size")).toBe(true);

    await user.click(screen.getByRole("radio", { name: "Default" }));
    await waitFor(() => { expect(document.documentElement.dataset.textSize).toBeUndefined(); });
  });
});

describe("zoom", () => {
  it("steps with Ctrl + wheel, Ctrl + plus/minus and Ctrl+0, and is saved", async () => {
    const core = fakeCore();
    render(<App initialSection="settings" />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    await waitFor(() => { expect(core.zoom()).toBe(110); });
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    await waitFor(() => { expect(core.zoom()).toBe(90); });
    expect(await screen.findByText("90%")).toBeInTheDocument();

    fireEvent.wheel(window, { deltaY: -120, ctrlKey: true });
    await waitFor(() => { expect(core.zoom()).toBe(100); });
    fireEvent.wheel(window, { deltaY: 120, ctrlKey: true });
    await waitFor(() => { expect(core.zoom()).toBe(90); });
    // A wheel without Ctrl is only scrolling.
    fireEvent.wheel(window, { deltaY: 120 });
    expect(core.zoom()).toBe(90);

    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    await waitFor(() => { expect(core.zoom()).toBe(100); });
    // Zoom is view state: it never reaches the audit log.
    expect(core.audit().some((e) => e.resource.includes("zoom"))).toBe(false);
  });

  it("is set with the buttons in Settings", async () => {
    const core = fakeCore({ zoom: 150 });
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    expect(await screen.findByText("150%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(await screen.findByText("175%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(await screen.findByText("100%")).toBeInTheDocument();
    expect(core.zoom()).toBe(100);
  });
});

describe("last open chat", () => {
  it("reopens the chat that was open and remembers a change", async () => {
    const first = chat("c-1", "Trip to Rome");
    const second = chat("c-2", "Groceries");
    const core = fakeCore({
      conversations: [
        { conversation: first, messages: [message({ conversationId: "c-1", role: "user", content: "Where to eat?" })] },
        { conversation: second, messages: [message({ conversationId: "c-2", role: "user", content: "Milk" })] },
      ],
      lastConversation: "c-1",
    });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    expect(await screen.findByText("Where to eat?")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: /Groceries/ }));
    expect(await screen.findByText("Milk")).toBeInTheDocument();
    await waitFor(() => { expect(core.lastConversation()).toBe("c-2"); });
  });

  it("starts a new chat when none was open", async () => {
    const core = fakeCore();
    render(<App initialSection="chat" />);
    await screen.findByRole("navigation", { name: "Sections" });
    expect(core.lastConversation()).toBeNull();
  });
});

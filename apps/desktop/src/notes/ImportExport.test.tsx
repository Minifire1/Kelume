import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { fakeCore, note } from "../test/fakeCore";

async function openNotes(user: ReturnType<typeof userEvent.setup>) {
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { name: "New conversation" });
  await user.click(screen.getByRole("button", { name: /^Notes/ }));
  await screen.findByRole("heading", { level: 1, name: "Notes" });
}

async function allow(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Allow once" }));
}

describe("import", () => {
  it("shows what a folder holds, imports it and names what was left out", async () => {
    fakeCore({
      importPreview: { name: "Vault", obsidian: true, notes: 2, folders: 1, images: 3, otherFiles: 0 },
      importResult: {
        folderId: "f9",
        folder: "Vault",
        notes: 2,
        images: 1,
        problems: ["Trip.md: map.svg was not found or cannot be kept"],
        moreProblems: 0,
      },
    });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect(await screen.findByText("Obsidian vault")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 2 notes" }));
    expect(await screen.findByText(/2 notes and 1 image imported/)).toBeInTheDocument();
    expect(screen.getByText("Trip.md: map.svg was not found or cannot be kept")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Imported 1/ })).toBeInTheDocument();
  });

  it("stays as it was when the folder window is closed", async () => {
    fakeCore({});
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await user.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect(await screen.findByRole("button", { name: "Choose a folder…" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
  });
});

describe("PDF and Markdown", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prints a note after asking, with links as their words", async () => {
    const printed: string[] = [];
    const print = vi.fn(() => {
      printed.push(document.querySelector(".print-sheet")?.textContent ?? "");
      window.dispatchEvent(new Event("afterprint"));
    });
    window.print = print;
    fakeCore({ notes: [note({ id: "n1", title: "Packing", body: "Ask [[Ada|her]] about **socks**" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(await screen.findByRole("button", { name: /Packing/ }));
    await user.click(await screen.findByRole("button", { name: "PDF" }));
    await allow(user);
    await waitFor(() => {
      expect(print).toHaveBeenCalledOnce();
    });
    expect(printed[0]).toContain("Packing");
    expect(printed[0]).toContain("Ask her about socks");
    await waitFor(() => {
      expect(document.querySelector(".print-sheet")).toBeNull();
    });
  });

  it("saves one chat as a Markdown file and says where", async () => {
    fakeCore({});
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Plan the trip{Enter}");
    await user.click(await screen.findByRole("button", { name: "Export .md" }));
    await allow(user);
    expect(await screen.findByText(/^Saved to .*exports/)).toBeInTheDocument();
  });
});

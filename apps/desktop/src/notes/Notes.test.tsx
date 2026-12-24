import { Editor } from "@tiptap/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, note } from "../test/fakeCore";
import { noteExtensions, noteMarkdown } from "./extensions";
import { SAVE_DELAY_MS } from "./NoteEditor";

async function openNotes(user: ReturnType<typeof userEvent.setup>) {
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { name: "New conversation" });
  await user.click(screen.getByRole("button", { name: /^Notes/ }));
  await screen.findByRole("heading", { level: 1, name: "Notes" });
}

describe("note text", () => {
  it("round-trips the Markdown the editor can show without changing it", () => {
    const samples = [
      "# Title\n\nSome **bold** and *italic* and `code` and ~~strike~~.",
      "- one\n- two\n  - nested\n\n1. first\n2. second",
      "> quoted\n\n```rust\nfn main() {}\n```\n\n---\n\nA [link](https://example.com) here.",
      "Line one  \nhard break\n\n## Sub\n\nplain text",
      "Ends in a heading\n\n## Last",
      "Ends in code\n\n```\nx\n```",
    ];
    for (const markdown of samples) {
      const editor = new Editor({ extensions: noteExtensions(), content: markdown, contentType: "markdown" });
      expect(noteMarkdown(editor)).toBe(markdown);
      editor.destroy();
    }
  });

  it("keeps images as part of their line, wherever they are", () => {
    const id = "0123456789abcdef0123456789abcdef";
    const samples = [
      `![a map](kelume-image:${id})`,
      `Before ![](kelume-image:${id}) after\n\n- ![in a list](kelume-image:${id})`,
      '![web](https://example.com/a.png "Title") and ![b](<my file.png>)',
      "![odd \\[name\\]](a.png)",
    ];
    for (const markdown of samples) {
      const editor = new Editor({ extensions: noteExtensions(), content: markdown, contentType: "markdown" });
      expect(editor.getHTML()).toContain("<img");
      expect(noteMarkdown(editor)).toBe(markdown);
      editor.destroy();
    }
  });

  it("saves signs as they were typed, except where they would become Markdown", () => {
    const samples: [string, string][] = [
      ["Q&A, a -> b, 5 > 3 < 4, R&D &", "Q&A, a -> b, 5 > 3 < 4, R&D &"],
      ["the entity &amp; itself", "the entity &amp;amp; itself"],
      ["a <b> tag", "a &lt;b> tag"],
      ["> not a quote > here", "&gt; not a quote > here"],
    ];
    for (const [typed, saved] of samples) {
      const editor = new Editor({ extensions: noteExtensions(), content: "", contentType: "markdown" });
      editor.view.dispatch(editor.state.tr.insertText(typed, 1));
      expect(noteMarkdown(editor)).toBe(saved);
      const again = new Editor({ extensions: noteExtensions(), content: saved, contentType: "markdown" });
      expect(again.getText()).toBe(typed);
      expect(noteMarkdown(again)).toBe(saved);
      editor.destroy();
      again.destroy();
    }
  });

  it("leaves out the empty line the editor keeps after a heading", () => {
    const editor = new Editor({ extensions: noteExtensions(), content: "## Plan", contentType: "markdown" });
    editor.commands.focus("end");
    editor.commands.enter();
    editor.commands.insertContent("Ship it");
    expect(noteMarkdown(editor)).toBe("## Plan\n\nShip it");
    editor.destroy();
  });

  it("saves the browser's no-break spaces as plain spaces", () => {
    const editor = new Editor({ extensions: noteExtensions(), content: "", contentType: "markdown" });
    editor.commands.insertContent("Ship M4\u00a0today");
    expect(noteMarkdown(editor)).toBe("Ship M4 today");
    editor.destroy();
  });
});

describe("images in notes", () => {
  const png = () => new File([new Uint8Array([1, 2, 3])], "Floor plan.png", { type: "image/png" });

  it("keeps a picked image with the note and shows it", async () => {
    const { calls } = fakeCore({ notes: [note({ id: "n1", title: "House", body: "Rooms" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(await screen.findByRole("button", { name: /House/ }));
    await user.upload(await screen.findByLabelText("Image files"), png());

    const shown = await screen.findByRole("img", { name: "Floor plan" });
    expect(shown).toHaveAttribute("src", "data:image/png;base64,AQID");
    expect(calls.find((c) => c.cmd === "add_note_image")?.args).toEqual({ noteId: "n1", data: "AQID" });
    await waitFor(
      () => {
        expect(calls.filter((c) => c.cmd === "save_note").at(-1)?.args.body).toMatch(/!\[Floor plan\]\(kelume-image:0{31}1\)/);
      },
      { timeout: SAVE_DELAY_MS + 3000 },
    );
  });

  it("says when an image is on the web instead of loading it", async () => {
    fakeCore({ notes: [note({ id: "n1", title: "Clip", body: "![Logo](https://example.com/logo.png)" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(await screen.findByRole("button", { name: /Clip/ }));
    expect(await screen.findByText("Image on the web, not loaded: Logo")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Logo" })).not.toBeInTheDocument();
  });
});

describe("notes", () => {
  it("creates a note and saves the title on its own, naming the revision it started from", async () => {
    const { calls } = fakeCore();
    const user = userEvent.setup();
    await openNotes(user);
    expect(screen.getByText(/No notes yet/)).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: /^New note/ })[0] as HTMLElement);
    const title = await screen.findByRole("textbox", { name: "Note title" });
    expect(title).toHaveValue("Untitled");
    await user.clear(title);
    await user.type(title, "Groceries");

    // The save comes after the autosave pause, which is as long as waitFor's
    // default timeout: give it room on a slow machine.
    await waitFor(
      () => {
        expect(calls.filter((c) => c.cmd === "save_note").at(-1)?.args).toMatchObject({ title: "Groceries" });
      },
      { timeout: SAVE_DELAY_MS + 3000 },
    );
    expect(calls.find((c) => c.cmd === "save_note")?.args.baseRevision).toBe(1);
    const list = screen.getByRole("list", { name: "Notes" });
    expect(await within(list).findByRole("button", { name: /Groceries/ })).toBeInTheDocument();
    expect(await screen.findByText(/^Saved .* · rev \d+$/)).toBeInTheDocument();
  });

  it("moves focus to the text at once when Enter is pressed in the title", async () => {
    fakeCore({ notes: [note({ id: "n1", title: "Plan", body: "x" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Plan/ }));
    const title = await screen.findByRole("textbox", { name: "Note title" });
    title.focus();
    await user.keyboard("{Enter}");
    // No waiting for a frame: the next key must already land in the text.
    expect(screen.getByRole("textbox", { name: "Note text" })).toHaveFocus();
  });

  it("shows a stored note's Markdown as formatted text", async () => {
    fakeCore({ notes: [note({ id: "n1", title: "Plan", body: "## Steps\n\n- **ship** it" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Plan/ }));

    const body = await screen.findByLabelText("Note text");
    expect(within(body).getByRole("heading", { level: 2, name: "Steps" })).toBeInTheDocument();
    expect(within(body).getByText("ship").tagName).toBe("STRONG");
  });

  it("finds a note with Ctrl+K from anywhere and opens it", async () => {
    fakeCore({
      notes: [
        note({ id: "n1", title: "Trip", body: "Pack the passport and charger" }),
        note({ id: "n2", title: "Recipes", body: "Basil pesto" }),
      ],
    });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });

    await user.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox", { name: "Search notes and commands" });
    await user.type(box, "passp");
    const option = await screen.findByRole("option", { name: /Trip/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(within(option).getByText("passp").tagName).toBe("MARK");
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("textbox", { name: "Note title" })).toHaveValue("Trip");
    expect(screen.queryByRole("combobox", { name: "Search notes and commands" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Notes/ })).toHaveAttribute("aria-current", "page");
  });

  it("says so when no note matches", async () => {
    fakeCore({ notes: [note({ title: "Trip", body: "passport" })] });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "Search notes and commands" }), "zebra");
    expect(await screen.findByText("No command or note matches “zebra”.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("combobox", { name: "Search notes and commands" })).not.toBeInTheDocument();
  });

  it("moves a note to the trash, can undo it, and asks before deleting it for good", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "Old idea", body: "x" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Old idea/ }));
    await user.click(await screen.findByRole("button", { name: "Move to trash" }));

    // Moving to the trash asks nothing and keeps the note.
    expect(await screen.findByRole("status")).toHaveTextContent("“Old idea” moved to the trash.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(core.notes()[0]?.trashedAt).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("textbox", { name: "Note title" })).toHaveValue("Old idea");
    expect(core.notes()[0]?.trashedAt).toBeNull();

    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    await user.click(await screen.findByRole("button", { name: /^Trash/ }));
    const trash = await screen.findByRole("list", { name: "Notes in the trash" });
    await user.click(within(trash).getByRole("button", { name: "Delete Old idea for good" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete the note “Old idea” and its whole history.");
    await user.click(within(dialog).getByRole("button", { name: "Allow once" }));

    await waitFor(() => {
      expect(core.notes()).toEqual([]);
    });
    expect(await screen.findByText(/The trash is empty/)).toBeInTheDocument();
    expect(core.audit().map((e) => e.action)).toContain("note.delete");
  });

  it("restores a note from the trash and empties the rest after asking", async () => {
    const trashedAt = new Date().toISOString();
    const core = fakeCore({
      notes: [
        note({ id: "n1", title: "Keep me", trashedAt }),
        note({ id: "n2", title: "Drop me", trashedAt }),
        note({ id: "n3", title: "Drop me too", trashedAt }),
      ],
    });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /^Trash/ }));
    await user.click(await screen.findByRole("button", { name: "Restore Keep me" }));
    expect(await screen.findByRole("button", { name: /Keep me/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Empty trash" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Delete the 2 notes in the trash");
    await user.click(within(dialog).getByRole("button", { name: "Allow once" }));
    await waitFor(() => {
      expect(core.notes().map((n) => n.title)).toEqual(["Keep me"]);
    });
  });

  it("saves at once with Ctrl+S", async () => {
    const { calls } = fakeCore({ notes: [note({ id: "n1", title: "Plan", body: "x" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Plan/ }));
    const title = await screen.findByRole("textbox", { name: "Note title" });
    await user.type(title, " B");
    await user.keyboard("{Control>}s{/Control}");
    // Before the autosave pause could have ended.
    await waitFor(
      () => {
        expect(calls.find((c) => c.cmd === "save_note")?.args.title).toBe("Plan B");
      },
      { timeout: SAVE_DELAY_MS - 200 },
    );
  });

  it("shows the note's Markdown in the source view", async () => {
    fakeCore({ notes: [note({ id: "n1", title: "Plan", body: "## Steps\n\n- **one**" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Plan/ }));
    await user.click(await screen.findByRole("button", { name: "Markdown" }));
    const source = await screen.findByRole("textbox", { name: "Note Markdown source" });
    expect(source).toHaveTextContent("## Steps");
    expect(source).toHaveTextContent("- **one**");
  });

  it("shows what changed in a version and how it differs from now", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "Trip", body: "Leave Monday morning" })] });
    core.saveElsewhere("n1", "Leave Friday morning");
    core.saveElsewhere("n1", "Leave Friday morning\n\nPack light");
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(await screen.findByRole("button", { name: /Trip/ }));
    await user.click(await screen.findByRole("button", { name: "History" }));
    const history = await screen.findByRole("complementary", { name: "Note history" });
    const items = await within(history).findAllByRole("button", { name: /rev/ });
    expect(items).toHaveLength(3);
    const lines = () => [...history.querySelectorAll(".diff-added, .diff-removed")].map((e) => `${e.tagName} ${e.textContent}`);

    await user.click(items[1] as HTMLElement);
    expect(await within(history).findByRole("radio", { name: "What changed" })).toBeChecked();
    expect(lines()).toEqual(["DEL Leave Monday morning", "INS Leave Friday morning"]);
    await user.click(within(history).getByRole("radio", { name: "Compared with now" }));
    expect(lines().at(-1)).toBe("INS Pack light");

    // The first version has nothing before it; the newest is the note now.
    await user.click(items[2] as HTMLElement);
    await waitFor(() => {
      expect(within(history).queryByRole("radio", { name: "What changed" })).not.toBeInTheDocument();
    });
    await user.click(items[0] as HTMLElement);
    await waitFor(() => {
      expect(within(history).queryByRole("radio", { name: "Compared with now" })).not.toBeInTheDocument();
    });
  });

  it("never overwrites a note saved elsewhere and can keep both texts", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "Shared", body: "original" })] });
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Shared/ }));
    const title = await screen.findByRole("textbox", { name: "Note title" });

    core.saveElsewhere("n1", "written in another window");
    await user.type(title, " v2");

    const alert = await screen.findByRole("alert", {}, { timeout: 2000 });
    expect(alert).toHaveTextContent("This note was saved somewhere else since you opened it");
    expect(core.notes().find((n) => n.id === "n1")?.body).toBe("written in another window");

    await user.click(within(alert).getByRole("button", { name: "Keep both: save mine as a new note" }));
    expect(await screen.findByRole("textbox", { name: "Note title" })).toHaveValue("Shared v2 (my copy)");
    expect(core.notes().map((n) => n.title).sort()).toEqual(["Shared", "Shared v2 (my copy)"]);
  });

  it("restores an earlier version from the history", async () => {
    const core = fakeCore({ notes: [note({ id: "n1", title: "Essay", body: "first draft" })] });
    core.saveElsewhere("n1", "second draft");
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: /Essay/ }));
    await user.click(await screen.findByRole("button", { name: "History" }));

    const history = await screen.findByRole("complementary", { name: "Note history" });
    const items = await within(history).findAllByRole("button", { name: /rev/ });
    expect(items).toHaveLength(2);
    await user.click(items[1] as HTMLElement);
    await user.click(await within(history).findByRole("radio", { name: "Full text" }));
    expect(await within(history).findByText("first draft")).toBeInTheDocument();
    await user.click(within(history).getByRole("button", { name: "Restore this version" }));

    await waitFor(() => {
      expect(core.notes()[0]?.body).toBe("first draft");
    });
    expect(within(screen.getByLabelText("Note text")).getByText("first draft")).toBeInTheDocument();
  });

  it("makes folders and puts new notes in them", async () => {
    const { calls } = fakeCore();
    const user = userEvent.setup();
    await openNotes(user);
    await user.click(screen.getByRole("button", { name: "New folder" }));
    await user.type(screen.getByRole("textbox", { name: "New folder name" }), "Work{Enter}");

    const folder = await screen.findByRole("region", { name: "Folder Work" });
    await user.click(within(folder).getByRole("button", { name: "New note in Work" }));
    await screen.findByRole("textbox", { name: "Note title" });
    expect(calls.find((c) => c.cmd === "create_note")?.args.folderId).toBeTruthy();
    expect(await within(folder).findByRole("button", { name: /Untitled/ })).toBeInTheDocument();

    await user.click(within(folder).getByRole("button", { name: "New folder in Work" }));
    await user.type(screen.getByRole("textbox", { name: "New folder in Work" }), "Drafts{Enter}");
    const child = await within(folder).findByRole("region", { name: "Folder Drafts" });
    expect(within(child).getByRole("button", { name: "Delete Drafts" })).toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "create_folder").at(-1)?.args.parentId).toBeTruthy();
  });
});

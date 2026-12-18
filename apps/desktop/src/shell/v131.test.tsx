import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import type { Folder } from "../api/client";
import { fakeCore, note } from "../test/fakeCore";

// jsdom has no DataTransfer.
const transfer = () => ({
  dataTransfer: { effectAllowed: "", setData: () => undefined },
});
const sorter = () =>
  within(screen.getByRole("group", { name: "Sort and filter conversations" }));
const stamp = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString();
const folder = (
  id: string,
  name: string,
  parentId: string | null = null,
): Folder => ({
  id,
  parentId,
  name,
  createdAt: stamp(1),
  notes: 0,
  folders: 0,
});

async function openNotes() {
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { name: "New conversation" });
  await user.click(screen.getByRole("button", { name: /^Notes/ }));
  await screen.findByRole("heading", { level: 1, name: "Notes" });
  return user;
}

describe("v1.3.1 chat list sort and filter", () => {
  it("sorts and filters by date and model, and clears the filters", async () => {
    fakeCore({
      conversations: [
        {
          conversation: {
            id: "c1",
            title: "Old local chat",
            provider: "ollama",
            model: "qwen3:8b",
            createdAt: stamp(40),
            updatedAt: stamp(40),
          },
          messages: [],
        },
        {
          conversation: {
            id: "c2",
            title: "Fresh cloud chat",
            provider: "anthropic",
            model: "claude-opus-5-5",
            createdAt: stamp(0.1),
            updatedAt: stamp(0.1),
          },
          messages: [],
        },
        {
          conversation: {
            id: "c3",
            title: "Apple recipes",
            provider: "ollama",
            model: "qwen3:8b",
            createdAt: stamp(2),
            updatedAt: stamp(2),
          },
          messages: [],
        },
      ],
    });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    const titles = async () =>
      within(await screen.findByRole("list", { name: "Conversations" }))
        .getAllByRole("button")
        .map((b) => b.querySelector(".conversation-title")?.textContent);

    expect(await titles()).toEqual([
      "Fresh cloud chat",
      "Apple recipes",
      "Old local chat",
    ]);

    await user.click(screen.getByRole("button", { name: /Sort and filter/ }));
    await user.selectOptions(sorter().getByLabelText("Sort"), "title");
    expect(await titles()).toEqual([
      "Apple recipes",
      "Fresh cloud chat",
      "Old local chat",
    ]);

    await user.selectOptions(sorter().getByLabelText("Date"), "month");
    expect(await titles()).toEqual(["Apple recipes", "Fresh cloud chat"]);
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3 shown");

    await user.selectOptions(
      sorter().getByLabelText("Model"),
      "ollama:qwen3:8b",
    );
    expect(await titles()).toEqual(["Apple recipes"]);

    await user.selectOptions(
      sorter().getByLabelText("Model"),
      "anthropic:claude-opus-5-5",
    );
    await user.selectOptions(sorter().getByLabelText("Date"), "any");
    expect(await titles()).toEqual(["Fresh cloud chat"]);

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await titles()).toHaveLength(3);
  });
});

describe("v1.3.1 note folder tree", () => {
  it("folds a folder shut and open again", async () => {
    fakeCore({
      folders: [folder("f1", "Work")],
      notes: [note({ id: "n1", title: "Plan", folderId: "f1" })],
    });
    const user = await openNotes();
    const work = await screen.findByRole("region", { name: "Folder Work" });
    expect(
      await within(work).findByRole("button", { name: /Plan/ }),
    ).toBeInTheDocument();

    await user.click(
      within(work).getByRole("button", { name: "Fold folder Work" }),
    );
    expect(
      within(work).queryByRole("button", { name: /Plan/ }),
    ).not.toBeInTheDocument();
    expect(
      within(work).getByRole("button", { name: "Open folder Work" }),
    ).toHaveAttribute("aria-expanded", "false");

    await user.click(
      within(work).getByRole("button", { name: "Open folder Work" }),
    );
    expect(
      within(work).getByRole("button", { name: /Plan/ }),
    ).toBeInTheDocument();
  });

  it("moves a folder with everything in it by the Move list, and offers no folder inside itself", async () => {
    const { calls } = fakeCore({
      folders: [
        folder("f1", "Work"),
        folder("f2", "Clients", "f1"),
        folder("f3", "Home"),
      ],
      notes: [note({ id: "n1", title: "Brief", folderId: "f2" })],
    });
    const user = await openNotes();
    const work = await screen.findByRole("region", { name: "Folder Work" });
    await user.click(within(work).getByRole("button", { name: "Move Work" }));
    const list = screen.getByRole("combobox", { name: "Move Work to" });
    const options = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent.trim());
    expect(options).toEqual(["Top level", "Home"]);

    await user.selectOptions(list, "f3");
    await waitFor(() => {
      expect(calls.find((c) => c.cmd === "move_folder")?.args).toEqual({
        folderId: "f1",
        parentId: "f3",
      });
    });
    const home = await screen.findByRole("region", { name: "Folder Home" });
    const moved = await within(home).findByRole("region", {
      name: "Folder Work",
    });
    expect(
      within(moved).getByRole("region", { name: "Folder Clients" }),
    ).toBeInTheDocument();
    expect(
      within(moved).getByRole("button", { name: /Brief/ }),
    ).toBeInTheDocument();
  });

  it("moves a note into a folder and out again by dragging", async () => {
    const { calls } = fakeCore({
      folders: [folder("f1", "Work")],
      notes: [note({ id: "n1", title: "Loose idea", folderId: null })],
    });
    await openNotes();
    const work = await screen.findByRole("region", { name: "Folder Work" });
    const item = (
      await screen.findByRole("button", { name: /Loose idea/ })
    ).closest("li") as HTMLElement;

    fireEvent.dragStart(item, transfer());
    fireEvent.dragOver(work.querySelector(".folder-head") as HTMLElement);
    fireEvent.drop(work.querySelector(".folder-head") as HTMLElement);
    fireEvent.dragEnd(item);
    await waitFor(() => {
      expect(calls.find((c) => c.cmd === "move_note")?.args).toEqual({
        noteId: "n1",
        folderId: "f1",
      });
    });
    const inside = await within(work).findByRole("button", {
      name: /Loose idea/,
    });

    const column = document.querySelector(".notes-groups") as HTMLElement;
    fireEvent.dragStart(inside.closest("li") as HTMLElement, transfer());
    fireEvent.dragOver(column);
    fireEvent.drop(column);
    await waitFor(() => {
      expect(calls.filter((c) => c.cmd === "move_note").at(-1)?.args).toEqual({
        noteId: "n1",
        folderId: null,
      });
    });
  });

  it("refuses to drop a folder into itself", async () => {
    const { calls } = fakeCore({
      folders: [folder("f1", "Work"), folder("f2", "Clients", "f1")],
    });
    await openNotes();
    const work = await screen.findByRole("region", { name: "Folder Work" });
    const clients = within(work).getByRole("region", {
      name: "Folder Clients",
    });
    fireEvent.dragStart(
      work.querySelector(".folder-head") as HTMLElement,
      transfer(),
    );
    const head = clients.querySelector(".folder-head") as HTMLElement;
    expect(fireEvent.dragOver(head)).toBe(true); // not cancelled: not a drop target
    fireEvent.drop(head);
    expect(calls.some((c) => c.cmd === "move_folder")).toBe(false);
  });
});

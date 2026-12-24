// End-to-end checks of the M4 acceptance criteria against the built app:
// writing a note in the real editor, Markdown kept in the database, Ctrl+K
// search across a restart, export and delete through the permission prompt,
// the search index rebuilt when it is lost, and note text kept out of the
// logs and the audit log.
// Run with: KELUME_E2E_EXE=<path to kelume.exe> pnpm e2e

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { launch } from "./harness.js";
import { startMockOllama } from "./mock-ollama.js";

const created = [];

function freshDataDir() {
  const dir = mkdtempSync(join(tmpdir(), "kelume-e2e-"));
  created.push(dir);
  return join(dir, "data");
}

after(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

async function openNotes(page) {
  await page.getByRole("button", { name: /^Notes/ }).click();
  await page.getByRole("heading", { level: 1, name: "Notes" }).waitFor();
}

/** Ctrl+K, type, Enter: opens the best match. */
async function search(page, words) {
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: "Search notes and commands" });
  await box.fill(words);
  await page.getByRole("listbox", { name: "Matching notes" }).getByRole("option").first().waitFor();
  await page.keyboard.press("Enter");
  await box.waitFor({ state: "detached" });
}

async function allowOnce(page, title) {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.getByRole("button", { name: "Allow once" }).click();
  await dialog.waitFor({ state: "detached" });
}

describe("M4 notes and search", () => {
  it("saves Markdown from the editor, finds it after a restart, exports and deletes it, and logs none of it", async () => {
    const dataDir = freshDataDir();
    const planted = "PLANTED-NOTE-TEXT-3d9a";
    let app = await launch(dataDir);
    try {
      const { page } = app;
      await openNotes(page);
      await page.getByRole("button", { name: "New note", exact: true }).first().click();
      const title = page.getByRole("textbox", { name: "Note title" });
      await title.fill(`Launch ${planted}`);
      await page.keyboard.press("Enter"); // moves to the text
      // Markdown shortcuts typed into the editor become formatting.
      await page.keyboard.type("## Plan\nShip **M4** today ");
      await page.keyboard.type(planted);
      const body = page.getByLabel("Note text");
      await body.getByRole("heading", { level: 2, name: "Plan" }).waitFor();
      await body.locator("strong", { hasText: "M4" }).waitFor();
      await page.getByText(/^Saved .* · rev \d+$/).waitFor();
    } finally {
      await app.close();
    }

    const db = new DatabaseSync(join(dataDir, "kelume.db"));
    const row = db.prepare("SELECT title, body FROM notes").get();
    db.close();
    assert.equal(row.title, `Launch ${planted}`);
    assert.equal(row.body, `## Plan\n\nShip **M4** today ${planted}`);

    app = await launch(dataDir);
    try {
      const { page } = app;
      await search(page, planted.toLowerCase().slice(0, 12));
      assert.equal(await page.getByRole("textbox", { name: "Note title" }).inputValue(), `Launch ${planted}`);
      await page.getByLabel("Note text").getByRole("heading", { level: 2, name: "Plan" }).waitFor();

      await page.getByRole("button", { name: "Export .md" }).click();
      await allowOnce(page, "Export data");
      const saved = await page.getByText(/^Saved to /).textContent();
      const file = saved.replace(/^Saved to /, "");
      assert.ok(file.startsWith(join(dataDir, "exports")), file);
      assert.equal(readFileSync(file, "utf8"), `# Launch ${planted}\n\n## Plan\n\nShip **M4** today ${planted}\n`);

      // The trash keeps the note but takes it out of search.
      await page.getByRole("button", { name: "Move to trash" }).click();
      await page.getByRole("textbox", { name: "Note title" }).waitFor({ state: "detached" });
      await page.keyboard.press("Control+k");
      await page.getByRole("combobox", { name: "Search notes and commands" }).fill(planted.toLowerCase().slice(0, 12));
      await page.getByText(/^No command or note matches|no note contains every word/).waitFor();
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: /^Trash/ }).click();
      await page.getByRole("button", { name: `Delete Launch ${planted} for good` }).click();
      await allowOnce(page, "Delete a note");
      await page.getByText(/^The trash is empty/).waitFor();
    } finally {
      await app.close();
    }

    const audit = new DatabaseSync(join(dataDir, "kelume.db"));
    const rows = audit.prepare("SELECT * FROM audit_log").all();
    audit.close();
    assert.ok(rows.some((r) => r.action === "note.write" && r.decision === "allow"));
    assert.ok(rows.some((r) => r.action === "note.delete" && r.decision === "allow"));
    assert.ok(rows.some((r) => r.action === "data.export" && r.resource === "notes"));
    assert.ok(!JSON.stringify(rows).includes(planted), "the audit log holds no note title or text");
    for (const name of readdirSync(join(dataDir, "logs"))) {
      const text = readFileSync(join(dataDir, "logs", name), "utf8");
      assert.ok(!text.includes(planted), `${name} contains note text`);
    }
  });

  it("links notes, lists the links and gives them a note's new title", async () => {
    const dataDir = freshDataDir();
    const app = await launch(dataDir);
    try {
      const { page } = app;
      await openNotes(page);
      const title = page.getByRole("textbox", { name: "Note title" });
      const newNote = page.getByRole("button", { name: "New note", exact: true }).first();
      await newNote.click();
      await title.fill("Garden");
      await page.keyboard.press("Enter");
      await page.getByText(/^Saved .* · rev \d+$/).waitFor();
      await newNote.click();
      await page.waitForFunction(() => document.querySelector(".note-title")?.value === "Untitled");
      await title.fill("Diary");
      await page.keyboard.press("Enter");
      await page.keyboard.type("weeded the [[gar");
      await page.getByRole("listbox", { name: "Link to a note" }).getByRole("option", { name: "Garden" }).waitFor();
      await page.keyboard.press("Enter");
      await page.keyboard.type(" today");
      await page.locator(".wikilink", { hasText: "Garden" }).click({ modifiers: ["Control"] });
      await page.getByRole("button", { name: "Links 1" }).click();
      const panel = page.getByRole("complementary", { name: "Note links" });
      await panel.getByText("weeded the Garden today").waitFor();
      await title.fill("Allotment");
      await page.keyboard.press("Enter");
      await page.getByText("Links in 1 note now use the new title.").waitFor();
      await panel.getByText("weeded the Allotment today").waitFor();
    } finally {
      await app.close();
    }
    const db = new DatabaseSync(join(dataDir, "kelume.db"));
    const row = db.prepare("SELECT body FROM notes WHERE title = 'Diary'").get();
    db.close();
    assert.equal(row.body, "weeded the [[Allotment]] today");
  });

  it("keeps a pasted image, shows it again after a restart and in the history", async () => {
    const dataDir = freshDataDir();
    let app = await launch(dataDir);
    try {
      const { page } = app;
      await openNotes(page);
      await page.getByRole("button", { name: "New note", exact: true }).first().click();
      await page.getByRole("textbox", { name: "Note title" }).fill("Picture");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Look: ");
      await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 40;
        canvas.height = 30;
        const blob = await new Promise((done) => canvas.toBlob(done));
        const data = new DataTransfer();
        data.items.add(new File([blob], "image.png", { type: "image/png" }));
        document
          .querySelector(".note-body")
          .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await page.waitForFunction(() => document.querySelector(".note-image img")?.naturalWidth === 40);
      await page.getByText(/^Saved .* · rev \d+$/).waitFor();
    } finally {
      await app.close();
    }

    const db = new DatabaseSync(join(dataDir, "kelume.db"));
    const row = db.prepare("SELECT body FROM notes").get();
    const image = db.prepare("SELECT id, mime FROM note_images").get();
    db.close();
    assert.equal(image.mime, "image/png");
    assert.equal(row.body, `Look: ![](kelume-image:${image.id})`);

    app = await launch(dataDir);
    try {
      const { page } = app;
      await search(page, "look");
      await page.waitForFunction(() => document.querySelector(".note-image img")?.naturalWidth === 40);
      await page.getByRole("button", { name: "History" }).click();
      await page.getByRole("button", { name: /current/ }).click();
      await page.getByRole("radio", { name: "Full text" }).check();
      await page.waitForFunction(() => document.querySelector(".md-kept-image")?.naturalWidth === 40);
    } finally {
      await app.close();
    }
  });

  it("opens a note beside the chat and summarizes a chat into one", async () => {
    const ollama = await startMockOllama();
    const dataDir = freshDataDir();
    const app = await launch(dataDir);
    try {
      const { page } = app;
      await page.getByRole("button", { name: /Settings/ }).click();
      await page.getByRole("textbox", { name: "Ollama address" }).fill(ollama.url);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("table", { name: "Installed models" }).getByText("qwen3:8b").waitFor();
      await page.getByRole("button", { name: /^Chat/ }).click();
      // The first queued title is for naming the chat; the summary is asked the same way.
      ollama.nameNext("Lisbon");
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("Plan the trip");
      await box.press("Enter");
      await page.getByRole("heading", { level: 1, name: "Lisbon" }).waitFor();
      ollama.nameNext("They planned a trip.");
      await page.getByRole("button", { name: "Summarize to note" }).click();
      const panel = page.getByRole("complementary", { name: "Note beside the chat" });
      await panel.getByText("They planned a trip.").waitFor();
      assert.equal(await panel.getByRole("textbox", { name: "Note title" }).inputValue(), "Summary: Lisbon");
      await panel.getByRole("button", { name: "Close" }).click();
      await panel.waitFor({ state: "detached" });
    } finally {
      await app.close();
      await ollama.close();
    }
  });

  it("imports a folder of Markdown files and prints a note", async () => {
    const vault = mkdtempSync(join(tmpdir(), "kelume-vault-"));
    created.push(vault);
    writeFileSync(join(vault, "Imported plan.md"), "---\ntags: [travel]\n---\nPack the **camera**.\n");
    const app = await launch(freshDataDir(), { KELUME_E2E_IMPORT_DIR: vault });
    try {
      const { page } = app;
      await openNotes(page);
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await page.getByRole("button", { name: "Choose a folder…" }).click();
      await page.getByRole("button", { name: "Import 1 note" }).click();
      await page.getByText(/1 note imported into the folder/).waitFor();
      await page.getByRole("button", { name: /Imported plan/ }).click();
      await page.getByLabel("Note text").locator("strong", { hasText: "camera" }).waitFor();
      // The real print window cannot be driven: record what would be printed.
      await page.evaluate(() => {
        window.print = () => {
          document.body.dataset.printed = document.querySelector(".print-sheet").textContent;
        };
      });
      await page.getByRole("button", { name: "PDF", exact: true }).click();
      await allowOnce(page, "Export data");
      await page.waitForFunction(() => document.body.dataset.printed?.includes("Pack the camera."));
    } finally {
      await app.close();
    }
  });

  it("rebuilds a lost search index when it starts", async () => {
    const dataDir = freshDataDir();
    let app = await launch(dataDir);
    try {
      const { page } = app;
      await openNotes(page);
      await page.getByRole("button", { name: "New note", exact: true }).first().click();
      await page.getByRole("textbox", { name: "Note title" }).fill("Garden");
      await page.keyboard.press("Enter");
      await page.keyboard.type("tomatoes and basil");
      await page.getByText(/^Saved .* · rev \d+$/).waitFor();
    } finally {
      await app.close();
    }

    for (const name of ["index.db", "index.db-wal", "index.db-shm"]) {
      rmSync(join(dataDir, name), { force: true });
    }
    assert.ok(!existsSync(join(dataDir, "index.db")));

    app = await launch(dataDir);
    try {
      const { page } = app;
      await search(page, "tomato");
      assert.equal(await page.getByRole("textbox", { name: "Note title" }).inputValue(), "Garden");
    } finally {
      await app.close();
    }
    assert.ok(existsSync(join(dataDir, "index.db")));
  });
});

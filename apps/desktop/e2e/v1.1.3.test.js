// End-to-end checks of v1.1.3 against the built app and the fake Ollama:
// tables, checklists and highlighted code in replies, the Local badge,
// titles that follow the topic, and searching other chats on request.
// Run with: KELUME_E2E_EXE=<path to kelume.exe> pnpm e2e

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { launch } from "./harness.js";
import { startMockOllama } from "./mock-ollama.js";

const created = [];
let ollama;

before(async () => {
  ollama = await startMockOllama();
});

after(async () => {
  await ollama?.close();
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function freshDataDir() {
  const dir = mkdtempSync(join(tmpdir(), "kelume-e2e-"));
  created.push(dir);
  return join(dir, "data");
}

async function send(page, text) {
  // Enter does nothing while a reply is still being finished.
  await page.getByRole("button", { name: "Stop generating" }).waitFor({ state: "detached" });
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.keyboard.press("Enter");
}

describe("v1.1.3", () => {
  it("renders rich replies, keeps the title on topic and searches other chats when asked", async () => {
    const app = await launch(freshDataDir());
    try {
      const { page } = app;
      await page.getByRole("button", { name: /Settings/ }).click();
      await page.getByRole("textbox", { name: "Ollama address" }).fill(ollama.url);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("table", { name: "Installed models" }).getByText("qwen3:8b").waitFor();
      await page.getByRole("button", { name: /^Chat/ }).click();
      await page.getByRole("combobox").selectOption("qwen3:8b");
      const messages = page.getByRole("list", { name: "Messages" });

      // A rich reply: table, checklist, highlighted code, and where it ran.
      ollama.script({
        content: [
          "| Day | Plan |\n| --- | --- |\n| Mon | Louvre tickets |\n\n",
          "- [x] Flights\n- [ ] Museum pass\n\n",
          "```python\ndef total(days):\n    return 38\n```\n",
        ],
      });
      ollama.nameNext("Paris museum plan");
      await send(page, "Plan the Louvre tickets for my Paris week");
      await messages.getByRole("table").getByRole("cell", { name: "Louvre tickets" }).waitFor();
      assert.equal(await messages.getByRole("checkbox", { name: "Done" }).count(), 1);
      await messages.locator(".hljs-keyword", { hasText: "def" }).waitFor();
      await messages.getByRole("button", { name: "Copy the python code" }).waitFor();
      await messages.locator(".where-badge", { hasText: "Local" }).waitFor();
      await page.getByRole("heading", { level: 1, name: "Paris museum plan" }).waitFor();
      assert.equal(ollama.titleRequests.length, 1);

      // Exchanges 2 and 3 ask the model nothing about the title; the 4th asks
      // whether it still fits, and the topic has moved on.
      await send(page, "Which day for Orsay?");
      await messages.getByText("Hello from the mock.").first().waitFor();
      await send(page, "Now help me with my CV");
      await messages.getByText("Hello from the mock.").nth(1).waitFor();
      assert.equal(ollama.titleRequests.length, 1);
      ollama.nameNext("Writing my CV");
      await send(page, "Make the CV one page");
      await page.getByRole("heading", { level: 1, name: "Writing my CV" }).waitFor();
      assert.equal(ollama.titleRequests.length, 2);
      assert.match(ollama.titleRequests[1].messages[0].content, /titled "Paris museum plan"/);

      // A new chat that asks to search the others: the excerpt goes with the
      // message and is linked on it.
      await page.getByRole("button", { name: /New conversation/ }).click();
      await page.getByRole("button", { name: "Search my chats" }).click();
      await send(page, "What did we plan for the Louvre tickets?");
      const sent = messages.getByRole("list", { name: "Sent with this message" });
      await sent.getByRole("button", { name: "Writing my CV" }).waitFor();
      const asked = ollama.chatRequests.at(-1).messages.at(-1).content;
      assert.match(asked, /search their other chats/);
      assert.match(asked, /<chat title="Writing my CV">/);
      assert.match(asked, /Louvre tickets/);
      assert.equal(await page.getByRole("button", { name: "Search my chats" }).getAttribute("aria-pressed"), "false");

      // Following the link opens that chat.
      await sent.getByRole("button", { name: "Writing my CV" }).click();
      await page.getByRole("heading", { level: 1, name: "Writing my CV" }).waitFor();
    } finally {
      await app.close();
    }
  });
});

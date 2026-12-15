// End-to-end checks of v1.1.4 against the built app and a fake GitHub API:
// the update notice in the status bar, Settings › Updates and its switch,
// and the "What's new" panel after an upgrade.
// Run with: KELUME_E2E_EXE=<path to kelume.exe> pnpm e2e

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";

import { launch } from "./harness.js";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const created = [];
let github;

/** A fake api.github.com that answers the latest-release request. */
async function startFakeGithub() {
  const state = { tag: "v9.9.9", requests: [] };
  const server = createServer((req, res) => {
    state.requests.push({ url: req.url, headers: req.headers });
    if (req.url !== "/repos/Minifire1/kelume/releases/latest") {
      res.writeHead(404).end("{}");
      return;
    }
    const body = JSON.stringify({
      tag_name: state.tag,
      draft: false,
      prerelease: false,
      published_at: "2026-12-20T09:00:00Z",
      body: "Notes",
    });
    res.writeHead(200, { "content-type": "application/json" }).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

before(async () => {
  github = await startFakeGithub();
});

after(async () => {
  await github?.close();
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

function freshDataDir() {
  const dir = mkdtempSync(join(tmpdir(), "kelume-e2e-"));
  created.push(dir);
  return join(dir, "data");
}

describe("v1.1.4", () => {
  it("tells when a new version is out and can be switched off", async () => {
    github.state.requests.length = 0;
    const dataDir = freshDataDir();
    const env = { KELUME_E2E_RELEASES_URL: github.url };
    let app = await launch(dataDir, env);
    try {
      const { page } = app;
      const notice = page.getByRole("button", { name: "Kelume 9.9.9 is available" });
      await notice.waitFor();
      assert.equal(github.state.requests.length, 1, "one request after the welcome screen");
      const head = github.state.requests[0].headers;
      assert.equal(head["user-agent"], "Kelume");
      assert.equal(head.authorization, undefined);

      // The notice leads to Settings › Updates.
      await notice.click();
      await page.getByRole("heading", { level: 2, name: "Updates" }).waitFor();
      await page.getByText(`Kelume 9.9.9 is available`, { exact: false }).first().waitFor();
      await page.getByRole("button", { name: "Get Kelume 9.9.9" }).waitFor();
      // No "What's new" on a fresh install; it opens from here on request.
      assert.equal(await page.getByRole("dialog").count(), 0);
      await page.getByRole("button", { name: `What's new in ${VERSION}` }).click();
      const dialog = page.getByRole("dialog", { name: "What's new" });
      await dialog.getByRole("region", { name: `Version ${VERSION}` }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });

      // Check now asks again; up to date once the release is ours.
      github.state.tag = `v${VERSION}`;
      await page.getByRole("button", { name: "Check now" }).click();
      await page.getByText(`Kelume ${VERSION} is the latest version.`, { exact: false }).waitFor();
      await notice.waitFor({ state: "detached" });
      assert.equal(github.state.requests.length, 2);

      await page.getByRole("radio", { name: "Only when I ask" }).check();
      await page.getByText("Kelume does not contact GitHub unless you press Check now.").waitFor();
    } finally {
      await app.close();
    }

    // Switched off: a new start sends nothing.
    github.state.tag = "v9.9.9";
    app = await launch(dataDir, env);
    try {
      const { page } = app;
      await page.getByRole("button", { name: /^Chat/ }).waitFor();
      await page.waitForTimeout(1500);
      assert.equal(github.state.requests.length, 2, "no request while the check is off");
      assert.equal(await page.getByRole("button", { name: "Kelume 9.9.9 is available" }).count(), 0);
    } finally {
      await app.close();
    }
  });

  it("shows What's new once after an upgrade", async () => {
    const dataDir = freshDataDir();
    const env = { KELUME_E2E_RELEASES_URL: github.url };
    let app = await launch(dataDir, env);
    await app.close();
    // As 1.1.3 left it: the welcome closed, no version recorded.
    const db = new DatabaseSync(join(dataDir, "kelume.db"));
    db.exec("DELETE FROM settings WHERE key = 'app.last_seen_version'");
    db.close();

    app = await launch(dataDir, env);
    try {
      const { page } = app;
      const dialog = page.getByRole("dialog", { name: "What's new" });
      await dialog.getByRole("region", { name: `Version ${VERSION}` }).waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "detached" });
    } finally {
      await app.close();
    }

    app = await launch(dataDir, env);
    try {
      const { page } = app;
      await page.getByRole("button", { name: /^Chat/ }).waitFor();
      await page.waitForTimeout(1000);
      assert.equal(await page.getByRole("dialog").count(), 0, "closed once, stays closed");
    } finally {
      await app.close();
    }
  });
});

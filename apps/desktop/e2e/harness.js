// Launches Kelume and attaches Playwright to its WebView2 window over the
// Chrome DevTools Protocol. Windows only. The executable must be a test build
// (cargo feature `e2e-devtools`), which opens the DevTools port named in
// KELUME_E2E_DEVTOOLS_PORT; the shipped app never does.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";

import { chromium } from "playwright-core";

export const EXE = process.env.KELUME_E2E_EXE ?? "";

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address ? address.port : 0);
      });
    });
  });
}

/** WebView2 keeps its browser processes per app identifier. */
const WEBVIEW_DATA_MARKER = "app.kelume.desktop";

/** How many WebView2 processes still belong to Kelume (they lock its profile). */
function kelumeWebviewProcesses() {
  const script =
    "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and " +
    `$_.CommandLine -like '*${WEBVIEW_DATA_MARKER}*' }).Count`;
  const result = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" });
  return Number.parseInt(result.stdout.trim(), 10) || 0;
}

class AppExited extends Error {}

async function waitFor(check, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      if (e instanceof AppExited) throw e;
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${String(lastError)}` : ""}`);
}

/**
 * Starts Kelume. `dataDir` sets KELUME_DATA_DIR; pass null to use the real
 * default location. `extraEnv` adds variables, such as the fake Anthropic
 * API's address. Returns the page plus the time until the first screen
 * showed. On a new data folder that is the welcome page: it is passed with
 * "Start using Kelume" unless `keepWelcome` is set. Since v1.2 the app opens
 * on Home; the suites written before that start in Chat, so unless
 * `landOnHome` is set the harness opens Chat once the shell is up.
 */
export async function launch(dataDir, extraEnv = {}, { keepWelcome = false, landOnHome = false } = {}) {
  if (!EXE) throw new Error("set KELUME_E2E_EXE to the kelume.exe to test");
  const port = await freePort();
  const env = { ...process.env, ...extraEnv, KELUME_E2E_DEVTOOLS_PORT: String(port) };
  if (dataDir === null) delete env.KELUME_DATA_DIR;
  else env.KELUME_DATA_DIR = dataDir;

  const startedAt = performance.now();
  const child = spawn(EXE, [], { env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  let exitCode;
  const exited = new Promise((resolve) =>
    child.once("exit", (code) => {
      exitCode = code;
      resolve();
    }),
  );
  let browser;

  /**
   * Closes the window the way a user would, so WebView2 shuts down cleanly,
   * and waits until its processes are gone. Starting the next instance while
   * they still hold the WebView2 profile makes the new instance fail.
   */
  async function close() {
    await browser?.close().catch(() => undefined);
    if (exitCode === undefined) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T"], { stdio: "ignore" });
      const timeout = new Promise((resolve) => setTimeout(() => resolve("timeout"), 10_000));
      if ((await Promise.race([exited, timeout])) === "timeout") {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      }
    }
    await exited;
    await waitFor(() => kelumeWebviewProcesses() === 0, 15_000, "WebView2 processes to exit");
  }

  try {
    const endpoint = `http://127.0.0.1:${port}`;
    await waitFor(
      async () => {
        if (exitCode !== undefined) {
          throw new AppExited(`kelume.exe exited early with code ${exitCode}. stderr:\n${stderr.trim() || "(empty)"}`);
        }
        return (await fetch(`${endpoint}/json/version`)).ok;
      },
      30_000,
      "the WebView2 DevTools port (is this an e2e-devtools build?)",
    );
    browser = await chromium.connectOverCDP(endpoint);
    const page = await waitFor(
      () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes("tauri.localhost")),
      15_000,
      "the Kelume page",
    );
    await page.waitForSelector("nav[aria-label='Sections'], main.welcome, main.fatal", { timeout: 15_000 });
    const startupMs = performance.now() - startedAt;
    const welcomed = (await page.locator("main.welcome").count()) > 0;
    if (!keepWelcome && welcomed) {
      await page.getByRole("button", { name: "Start using Kelume" }).click();
      await page.waitForSelector("nav[aria-label='Sections']", { timeout: 15_000 });
    } else if (!welcomed && !landOnHome && (await page.locator("main.fatal").count()) === 0) {
      await page.waitForSelector("#home-heading", { timeout: 15_000 });
      // A dialog already open at launch (What's new) makes the page inert: leave it on Home.
      if ((await page.locator("dialog[open]").count()) === 0) await page.getByRole("button", { name: /^Chat/ }).click();
    }
    return { page, startupMs, close };
  } catch (error) {
    // Never leave the app running: it would hold files open and keep node alive.
    await close();
    throw error;
  }
}

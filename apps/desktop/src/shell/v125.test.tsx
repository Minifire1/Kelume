import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { spanLine, todaySpan } from "../home/dial";
import { shownModel } from "../living/modelState";
import { recheckDelay } from "./ollama";
import { fakeCore, readyStatus } from "../test/fakeCore";

async function openHome() {
  render(<App />);
  return screen.findByRole("heading", { level: 1, name: /What are we working on/ });
}

describe("Home › Today", () => {
  const now = new Date(2026, 11, 17, 18, 5);
  const at = (h: number, m: number) => ({ at: new Date(2026, 11, 17, h, m).toISOString(), cloud: false });

  it("gives clock times, not a duration", () => {
    expect(spanLine(todaySpan([at(18, 0)], now))).toBe("at 18:00");
    const span = todaySpan([at(9, 5), at(18, 0), at(12, 30)], now);
    expect(span.count).toBe(3);
    expect(spanLine(span)).toBe("09:05 to 18:00");
  });

  it("leaves out yesterday and the future", () => {
    const yesterday = { at: new Date(2026, 11, 16, 23, 59).toISOString(), cloud: false };
    expect(todaySpan([yesterday, at(19, 0)], now).count).toBe(0);
    expect(spanLine(todaySpan([], now))).toBe("");
  });
});

describe("the model name on Home", () => {
  const status = {
    ...readyStatus(["gemma4:e4b", "qwen4:8b"]),
    loadedModels: ["gemma4:e4b", "qwen4:8b"],
  };

  it("prefers the model used last when several are in memory", () => {
    expect(shownModel(status, null, "qwen4:8b")).toBe("qwen4:8b");
    expect(shownModel(status, "gemma4:e4b", "qwen4:8b")).toBe("gemma4:e4b");
  });

  it("is the same name the top bar shows, not the first in Ollama's list", async () => {
    fakeCore({ status, defaultModel: "qwen4:8b" });
    await openHome();
    expect(await screen.findByText("qwen4:8b · in memory")).toBeInTheDocument();
    expect(screen.queryByText("gemma4:e4b · in memory")).not.toBeInTheDocument();
  });
});

describe("Home › Unload", () => {
  it("frees a loaded model and offers Load again", async () => {
    const core = fakeCore({ status: readyStatus(["qwen3:8b", "llama3.2:3b"]) });
    const user = userEvent.setup();
    await openHome();
    const shelf = within(await screen.findByRole("region", { name: "Models on this PC" }));
    expect(shelf.queryByRole("button", { name: "Unload llama3.2:3b from memory" })).not.toBeInTheDocument();

    await user.click(shelf.getByRole("button", { name: "Unload qwen3:8b from memory" }));
    expect(await shelf.findByRole("button", { name: "Load qwen3:8b into memory" })).toBeInTheDocument();
    expect(core.calls).toContainEqual({ cmd: "unload_model", args: { model: "qwen3:8b" } });
    expect(await screen.findByText("0 of 2 loaded")).toBeInTheDocument();
  });
});

describe("Settings › Window › Close to tray", () => {
  it("is off by default and saved as an audited setting", async () => {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    const box = await screen.findByRole("checkbox", { name: "Close to tray" });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => {
      expect(screen.getByRole("checkbox", { name: "Close to tray" })).toBeChecked();
    });
    expect(core.calls).toContainEqual({ cmd: "set_close_to_tray", args: { enabled: true } });
    expect(core.audit().some((e) => e.resource === "window.close_to_tray")).toBe(true);
  });
});

describe("loaded models stay current", () => {
  const now = Date.parse("2026-12-17T18:00:00Z");

  it("looks again just after the earliest unload time Ollama gave", () => {
    const times = ["2026-12-17T19:05:00.123456789+01:00", "2026-12-17T18:10:00Z"];
    expect(recheckDelay(times, now)).toBe(5 * 60 * 1000 + 123 + 2000);
  });

  it("sets no timer for past, unreadable or far-off times", () => {
    expect(recheckDelay([], now)).toBeNull();
    expect(recheckDelay(["2026-12-17T17:59:00Z", "soon"], now)).toBeNull();
    expect(recheckDelay(["2318-01-01T00:00:00Z"], now)).toBeNull(); // keep_alive -1
  });

  it("asks Ollama again once a model's unload time has passed", { timeout: 15000 }, async () => {
    // Far enough ahead that a slow first render still sees it in the future;
    // a time already past is ignored by design.
    const soon = new Date(Date.now() + 1500).toISOString();
    const core = fakeCore({ status: { ...readyStatus(["qwen3:8b"]), unloadTimes: [soon] } });
    await openHome();
    await waitFor(() => {
      expect(core.calls.filter((c) => c.cmd === "ollama_status").length).toBeGreaterThan(0);
    });
    const before = core.calls.filter((c) => c.cmd === "ollama_status").length;
    core.setStatus({ ...readyStatus(["qwen3:8b"]), loadedModels: [] });
    expect(await screen.findByText("0 of 1 loaded", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(core.calls.filter((c) => c.cmd === "ollama_status").length).toBeGreaterThan(before);
  });
});

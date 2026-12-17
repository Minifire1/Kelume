import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore } from "../test/fakeCore";
import { randomVariation } from "../sound/engine";
import { shownModel } from "../living/modelState";
import { UNREACHABLE } from "../test/fakeCore";

describe("sound variation", () => {
  it("stays small: a quarter of a semitone, 1.5 dB, a few milliseconds", () => {
    for (const r of [0, 0.5, 0.999999]) {
      const v = randomVariation(() => r);
      expect(Math.abs(Math.log2(v.pitch) * 1200)).toBeLessThanOrEqual(25.01);
      expect(Math.abs(20 * Math.log10(v.level))).toBeLessThanOrEqual(1.51);
      expect(v.brightness).toBeGreaterThanOrEqual(0.6);
      expect(v.brightness).toBeLessThanOrEqual(1.4);
      expect(Math.abs(v.timing)).toBeLessThanOrEqual(0.006);
    }
    expect(randomVariation(() => 0.5)).toEqual({ pitch: 1, level: 1, brightness: 1, timing: 0 });
  });
});

describe("the model name in the top bar", () => {
  const status = {
    address: "http://127.0.0.1:11434",
    state: "ready" as const,
    version: "0.13.0",
    message: null,
    models: [{ name: "gemma4:e4b" }, { name: "qwen4:8b" }] as never,
    loadedModels: ["qwen4:8b"],
    unloadTimes: [],
  };
  it("shows the model writing, else the one loaded, else the last used, else the first installed", () => {
    expect(shownModel(status, "qwen4:8b", "gemma4:e4b")).toBe("qwen4:8b");
    expect(shownModel(status, null, "gemma4:e4b")).toBe("qwen4:8b"); // loaded wins over the old default
    expect(shownModel({ ...status, loadedModels: [] }, null, "qwen4:8b")).toBe("qwen4:8b");
    expect(shownModel({ ...status, loadedModels: [] }, null, null)).toBe("gemma4:e4b");
    expect(shownModel(UNREACHABLE, null, "qwen4:8b")).toBeNull();
  });
});

describe("Settings › Appearance › Advanced", () => {
  it("is folded, and each switch is saved as an audited setting", async () => {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="settings" />);
    const summary = await screen.findByText("Advanced");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    await user.click(summary);
    await user.click(screen.getByRole("checkbox", { name: "Reply notice" }));
    await waitFor(() => { expect(screen.getByRole("checkbox", { name: "Reply notice" })).not.toBeChecked(); });
    expect(core.audit().some((e) => e.resource === "ui.behaviours")).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Idle animation" })).toBeChecked();
  });
});

describe("reply notice", () => {
  it("appears when a reply finishes away from Chat, opens that chat, and is cleared on arrival", async () => {
    const core = fakeCore();
    core.script({ kind: "reply", content: ["Done."] });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await user.type(await screen.findByRole("textbox", { name: /message/i }), "Plan my trip");
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }));
    // Straight away, before the reply has had a chance to finish.
    fireEvent.keyDown(window, { key: "h", ctrlKey: true });

    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("Reply ready");
    await user.click(within(notice).getByRole("button", { name: /Plan my trip/ }));
    expect(await screen.findByRole("heading", { level: 1, name: /Plan my trip/ })).toBeInTheDocument();
    expect(screen.queryByText("Reply ready")).not.toBeInTheDocument();
  });
});

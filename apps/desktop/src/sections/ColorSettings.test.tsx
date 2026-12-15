import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore } from "../test/fakeCore";

/** The test window reports light mode, so these are the light colors. */
async function openColors() {
  const core = fakeCore();
  const user = userEvent.setup();
  render(<App initialSection="chat" />);
  await screen.findByRole("heading", { name: "New conversation" });
  await user.click(screen.getByRole("button", { name: /Settings/ }));
  await screen.findByRole("group", { name: "Ready-made color sets" });
  return { ...core, user };
}

const setColorsCalls = (calls: { cmd: string; args: Record<string, unknown> }[]) =>
  calls.filter((c) => c.cmd === "set_colors");

describe("Settings > Appearance > Colors", () => {
  it("changes one color on its own, shows it at once and saves it", async () => {
    const { calls, user } = await openColors();

    await user.clear(screen.getByRole("textbox", { name: "Titles hex code" }));
    await user.type(screen.getByRole("textbox", { name: "Titles hex code" }), "#5ed37a");

    expect(document.documentElement.style.getPropertyValue("--ink-title")).toBe("#5ed37a");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe(""); // other colors untouched
    await waitFor(() => { expect(setColorsCalls(calls)).toHaveLength(1); }, { timeout: 3000 });
    const sent = setColorsCalls(calls)[0]?.args.colors as { light: { title: string; accent: string | null } };
    expect(sent.light.title).toBe("#5ed37a");
    expect(sent.light.accent).toBeNull();
  });

  it("takes a color from the picker and resets it again", async () => {
    const { calls, user } = await openColors();

    fireEvent.change(screen.getByLabelText("Accent color"), { target: { value: "#ff4d5a" } });
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#ff4d5a");

    await user.click(screen.getByRole("button", { name: "Reset Accent" }));
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("");
    await waitFor(() => { expect(setColorsCalls(calls).length).toBeGreaterThan(0); }, { timeout: 3000 });
  });

  it("warns when text would be hard to read, and ignores a half-typed code", async () => {
    const { user } = await openColors();

    await user.clear(screen.getByRole("textbox", { name: "Text hex code" }));
    await user.type(screen.getByRole("textbox", { name: "Text hex code" }), "#f0e8e0");
    expect(await screen.findByText(/Text: hard to read on/)).toBeInTheDocument();

    await user.clear(screen.getByRole("textbox", { name: "Text hex code" }));
    await user.type(screen.getByRole("textbox", { name: "Text hex code" }), "#cfc");
    expect(screen.getByRole("textbox", { name: "Text hex code" })).toHaveAttribute("aria-invalid", "true");
  });

  it("applies a ready-made set and resets everything", async () => {
    const { user } = await openColors();

    await user.click(screen.getByRole("button", { name: "Moss" }));
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#246b33");

    await user.click(screen.getByRole("button", { name: "Reset all colors" }));
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("");
    expect(screen.getByRole("button", { name: "Reset all colors" })).toBeDisabled();
  });
});

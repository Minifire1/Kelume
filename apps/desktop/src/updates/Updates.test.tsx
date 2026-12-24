// v1.1.4: the update check, Settings › Updates and the "What's new" panel.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, INFO } from "../test/fakeCore";
import { compareVersions, notesSince, RELEASES } from "./releases";

const statusBar = () => screen.getByRole("contentinfo", { name: "Status" });

describe("update check", () => {
  it("shows a newer release in the status bar, which leads to Settings › Updates", async () => {
    const core = fakeCore({ latestRelease: "9.9.9" });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);

    const notice = await within(statusBar()).findByRole("button", { name: "Kelume 9.9.9 is available" });
    expect(core.githubRequests()).toBe(1);
    await user.click(notice);

    const heading = await screen.findByRole("heading", { level: 2, name: "Updates" });
    expect(heading).toHaveFocus();
    expect(screen.getByText(new RegExp(`Kelume 9\\.9\\.9 is available, published .*You have ${INFO.appVersion.replaceAll(".", "\\.")}`))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Get Kelume 9.9.9" }));
    expect(core.openedPages()).toEqual(["9.9.9"]);
  });

  it("says nothing in the status bar while up to date, and Check now asks again", async () => {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await user.click(await screen.findByRole("button", { name: /Settings/ }));
    expect(await screen.findByText(`Kelume ${INFO.appVersion} is the latest version.`, { exact: false })).toBeInTheDocument();
    expect(within(statusBar()).queryByRole("button")).toBeNull();
    expect(core.githubRequests()).toBe(1);

    core.publish("9.9.9");
    await user.click(screen.getByRole("button", { name: "Check now" }));
    expect(await within(statusBar()).findByRole("button", { name: "Kelume 9.9.9 is available" })).toBeInTheDocument();
    expect(core.githubRequests()).toBe(2);
  });

  it("sends nothing while switched off, and the switch is a recorded settings change", async () => {
    const core = fakeCore({ updateCheck: false, latestRelease: "9.9.9" });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await user.click(await screen.findByRole("button", { name: /Settings/ }));
    expect(screen.getByRole("radio", { name: "Only when I ask" })).toBeChecked();
    expect(screen.getByText("Kelume does not contact GitHub unless you press Check now.")).toBeInTheDocument();
    expect(core.githubRequests()).toBe(0);
    expect(within(statusBar()).queryByRole("button")).toBeNull();

    await user.click(screen.getByRole("radio", { name: "Automatically" }));
    expect(await within(statusBar()).findByRole("button", { name: "Kelume 9.9.9 is available" })).toBeInTheDocument();
    expect(core.githubRequests()).toBe(1);
    expect(core.audit().map((e) => e.resource)).toContain("updates.check");
  });

  it("explains a failed check", async () => {
    fakeCore({ updateError: "GitHub could not be reached. Check the internet connection and try again." });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await user.click(await screen.findByRole("button", { name: /Settings/ }));
    expect(await screen.findByText(/The check did not work: GitHub could not be reached/)).toBeInTheDocument();
  });

  it("does not check during the welcome screen", async () => {
    const core = fakeCore({ welcomeDone: false });
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { level: 1, name: "Welcome to Kelume" });
    expect(core.githubRequests()).toBe(0);
  });
});

describe("What's new", () => {
  it("opens once after an upgrade and records it when closed", async () => {
    const core = fakeCore({ lastSeenVersion: null });
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    const dialog = await screen.findByRole("dialog", { name: "What's new" });
    expect(within(dialog).getByRole("region", { name: `Version ${INFO.appVersion}` })).toBeInTheDocument();
    expect(within(dialog).queryByRole("region", { name: "Version 1.1.3" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(core.audit().map((e) => e.resource)).toContain("app.last_seen_version");
  });

  it("lists every version since the last one seen, newest first", async () => {
    fakeCore({ lastSeenVersion: "1.1.2" });
    render(<App initialSection="chat" />);
    const dialog = await screen.findByRole("dialog", { name: "What's new" });
    const versions = within(dialog).getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(versions).toEqual(["Version 1.4.3", "Version 1.4.2", "Version 1.4.1", "Version 1.4.0", "Version 1.3.5", "Version 1.3.4", "Version 1.3.3", "Version 1.3.2", "Version 1.3.1", "Version 1.3.0", "Version 1.2.5", "Version 1.2.4", "Version 1.2.3", "Version 1.2.2", "Version 1.2.1", "Version 1.2.0", "Version 1.1.4", "Version 1.1.3"]);
    fireEvent(dialog, new Event("cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("stays shut when this version was already seen, and opens from Settings", async () => {
    fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await user.click(await screen.findByRole("button", { name: /Settings/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: `What's new in ${INFO.appVersion}` }));
    const dialog = screen.getByRole("dialog", { name: "What's new" });
    expect(within(dialog).getAllByRole("region")).toHaveLength(1);
  });

  it("has notes for the running version, newest first", () => {
    expect(RELEASES[0]?.version).toBe(INFO.appVersion);
    for (let i = 1; i < RELEASES.length; i++) {
      expect(compareVersions(RELEASES[i - 1]?.version ?? "", RELEASES[i]?.version ?? "")).toBeGreaterThan(0);
    }
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(notesSince("1.1.4", "1.1.4")).toEqual([]);
  });
});

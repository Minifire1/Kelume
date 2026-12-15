import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { fakeCore } from "../test/fakeCore";
import { configureSound, playSound } from ".";

const played: string[] = [];
const volumes: number[] = [];

// jsdom has no Web Audio: stand in for the synth and record what it is asked to play.
vi.mock("./engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("./engine")>();
  class FakeEngine {
    setVolume(v: number) {
      volumes.push(v);
    }
    play(name: string) {
      played.push(name);
    }
    close() {
      return Promise.resolve();
    }
  }
  return { ...real, SoundEngine: FakeEngine };
});

let clock = 0;
beforeEach(() => {
  played.length = 0;
  volumes.length = 0;
  clock += 10_000; // past every throttle left over from the last test
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("when sounds play", () => {
  it("plays nothing while sounds are off or at volume 0", () => {
    configureSound({ enabled: false, volume: 60 });
    playSound("tap");
    configureSound({ enabled: true, volume: 0 });
    playSound("reply");
    expect(played).toEqual([]);
  });

  it("never repeats one sound faster than it can be heard, and cuts bursts short", () => {
    configureSound({ enabled: true, volume: 60 });
    playSound("tap");
    clock += 10;
    playSound("tap"); // too soon
    clock += 60;
    playSound("tap");
    expect(played).toEqual(["tap", "tap"]);

    played.length = 0;
    clock += 1000;
    for (const name of ["send", "open", "notify", "error"] as const) playSound(name);
    expect(played).toEqual(["send", "open", "notify"]); // at most three at once
  });

  it("stays silent while the window is hidden", () => {
    configureSound({ enabled: true, volume: 60 });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    playSound("reply");
    expect(played).toEqual([]);
  });
});

describe("sounds in the app", () => {
  async function openSettings() {
    const core = fakeCore();
    const user = userEvent.setup();
    render(<App initialSection="chat" />);
    await screen.findByRole("heading", { name: "New conversation" });
    await user.click(screen.getByRole("button", { name: /Settings/ }));
    await screen.findByRole("group", { name: "Sound" });
    // Let the press that opened Settings finish its sound.
    await Promise.resolve();
    clock += 1000;
    played.length = 0;
    return { ...core, user };
  }

  const soundCalls = (calls: { cmd: string; args: Record<string, unknown> }[]) =>
    calls.filter((c) => c.cmd === "set_sound").map((c) => c.args.sound);

  it("taps on a button press, and each sample button plays its own sound", async () => {
    const { user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => {
      expect(played).toEqual(["tap"]);
    });
    clock += 1000;
    await user.click(screen.getByRole("button", { name: "Reply done" }));
    await waitFor(() => {
      expect(played).toEqual(["tap", "reply"]);
    });
  });

  it("turns sounds off and on from Settings, and saves the volume once the slider stops", async () => {
    const { calls, user } = await openSettings();
    await user.click(screen.getByRole("radio", { name: "Off" }));
    await waitFor(() => {
      expect(soundCalls(calls)).toEqual([{ enabled: false, volume: 60 }]);
    });
    expect(screen.queryByRole("slider", { name: "Volume" })).not.toBeInTheDocument();
    clock += 1000;
    await user.click(screen.getByRole("button", { name: "Check now" }));
    expect(played).toEqual([]);

    await user.click(screen.getByRole("radio", { name: "On" }));
    await waitFor(() => {
      expect(played).toEqual(["toggleOn"]);
    });
    const slider = await screen.findByRole("slider", { name: "Volume" });
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.change(slider, { target: { value: "25" } });
    await waitFor(() => {
      expect(soundCalls(calls).at(-1)).toEqual({ enabled: true, volume: 25 });
    });
    expect(soundCalls(calls)).toHaveLength(3); // off, on, one volume save
    expect(volumes.at(-1)).toBe(0.25);
  });
});

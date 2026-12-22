import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../App";
import { fakeCore, note } from "../test/fakeCore";

const notes = () => [
  note({ id: "n1", title: "Trip", body: "Ask [[Ada]] and write [[Packing]]" }),
  note({ id: "n2", title: "Ada", body: "Likes trains" }),
  note({ id: "n3", title: "Diary", body: "Planned the [[Trip]] today" }),
];

async function openTrip() {
  const core = fakeCore({ notes: notes() });
  const user = userEvent.setup();
  render(<App initialSection="notes" />);
  await user.click(await screen.findByRole("button", { name: /Trip/ }));
  await screen.findByRole("textbox", { name: "Note title" });
  return { core, user };
}

describe("v1.4.0 links between notes", () => {
  it("shows what links here and what the note links to, and follows both", async () => {
    const { core, user } = await openTrip();
    expect(screen.getByText("5 words · 1 min read")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Links 1" }));
    const panel = within(screen.getByRole("complementary", { name: "Note links" }));
    expect(panel.getByRole("button", { name: /Diary.*Planned the/ })).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: /Packing.*create it/ }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("Packing");
    });
    expect(core.notes().some((n) => n.title === "Packing")).toBe(true);
    // The panel stays open on the new note, which Trip links to.
    const next = within(screen.getByRole("complementary", { name: "Note links" }));
    await user.click(await next.findByRole("button", { name: /^Trip/ }));
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("Trip");
    });
  });

  it("gives links to a note its new title once the title is done", async () => {
    const { core, user } = await openTrip();
    const title = screen.getByRole("textbox", { name: "Note title" });
    await user.clear(title);
    await user.type(title, "Turin{Enter}");
    await waitFor(() => {
      expect(core.notes().find((n) => n.id === "n3")?.body).toBe("Planned the [[Turin]] today");
    });
    expect(await screen.findByText("Links in 1 note now use the new title.")).toBeInTheDocument();
  });
});

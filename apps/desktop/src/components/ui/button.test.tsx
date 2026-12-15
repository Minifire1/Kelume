import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "./button";

describe("Button", () => {
  it("renders a native button with the chosen variant classes", () => {
    render(<Button variant="primary">Send</Button>);
    const button = screen.getByRole("button", { name: "Send" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("data-slot", "button");
    expect(button.className).toContain("bg-primary");
  });

  it("lets a caller's class override a variant class", () => {
    render(<Button className="h-12">Tall</Button>);
    const button = screen.getByRole("button", { name: "Tall" });
    expect(button.className).toContain("h-12");
    expect(button.className).not.toContain("h-9");
  });

  it("renders its child instead of a button with asChild", () => {
    render(
      <Button asChild variant="ghost">
        <a href="#notes">Notes</a>
      </Button>,
    );
    expect(screen.getByRole("link", { name: "Notes" })).toHaveAttribute("data-slot", "button");
  });
});

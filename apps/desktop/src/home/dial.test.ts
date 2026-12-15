import { describe, expect, it } from "vitest";

import { arc, greeting, hourBuckets, polar, segments, startOfToday } from "./dial";

describe("dial geometry", () => {
  it("puts 0 degrees at the top and 90 degrees at the right", () => {
    const [tx, ty] = polar(100, 0);
    expect([Math.round(tx), Math.round(ty)]).toEqual([210, 110]);
    const [rx, ry] = polar(100, 90);
    expect([Math.round(rx), Math.round(ry)]).toEqual([310, 210]);
  });

  it("draws a clockwise arc and marks one past half a turn as large", () => {
    expect(arc(100, 0, 90)).toBe("M210.0 110.0 A100 100 0 0 1 310.0 210.0");
    expect(arc(100, 0, 270)).toContain(" 0 1 1 ");
  });

  it("splits a circle into equal segments with gaps", () => {
    const parts = segments(4, 10);
    expect(parts).toHaveLength(4);
    expect(parts[0]).toEqual([5, 85]);
    expect(parts[3]).toEqual([275, 355]);
  });
});

describe("hour buckets", () => {
  const now = new Date(2026, 11, 15, 15, 30);

  it("counts today's finished replies by local hour, local and cloud apart", () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m).toISOString();
    const buckets = hourBuckets(
      [
        { at: at(9, 5), cloud: false },
        { at: at(9, 40), cloud: false },
        { at: at(14), cloud: true },
        { at: new Date(2026, 11, 14, 23).toISOString(), cloud: false }, // yesterday
        { at: at(16), cloud: false }, // in the future: ignored
      ],
      now,
    );
    expect(buckets).toHaveLength(24);
    expect(buckets[9]).toEqual({ local: 2, cloud: 0 });
    expect(buckets[14]).toEqual({ local: 0, cloud: 1 });
    expect(buckets.reduce((n, b) => n + b.local + b.cloud, 0)).toBe(3);
  });

  it("asks for replies since local midnight and greets by the hour", () => {
    expect(new Date(startOfToday(now)).getHours()).toBe(0);
    expect(new Date(startOfToday(now)).getDate()).toBe(15);
    expect(greeting(new Date(2026, 11, 15, 3))).toBe("Good night.");
    expect(greeting(new Date(2026, 11, 15, 9))).toBe("Good morning.");
    expect(greeting(now)).toBe("Good afternoon.");
    expect(greeting(new Date(2026, 11, 15, 21))).toBe("Good evening.");
  });
});

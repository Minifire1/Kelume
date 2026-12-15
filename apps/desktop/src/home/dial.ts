import type { ReplyTime } from "../api/client";

/** A point on a circle around (210, 210), angle in degrees clockwise from the top. */
export function polar(radius: number, degrees: number): [number, number] {
  const rad = ((degrees - 90) * Math.PI) / 180;
  return [210 + radius * Math.cos(rad), 210 + radius * Math.sin(rad)];
}

/** An SVG arc path along a circle of `radius` between two angles (degrees, clockwise from the top). */
export function arc(radius: number, from: number, to: number): string {
  const [x1, y1] = polar(radius, from);
  const [x2, y2] = polar(radius, to);
  const large = to - from > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${radius} ${radius} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/** `count` equal segments around the circle with `gap` degrees between them. */
export function segments(count: number, gap: number): [number, number][] {
  const span = 360 / count;
  return Array.from({ length: count }, (_, i): [number, number] => [i * span + gap / 2, (i + 1) * span - gap / 2]);
}

export interface HourBucket {
  /** Replies written in this hour of today by local models. */
  local: number;
  /** ... by cloud models. */
  cloud: number;
}

/** Counts today's replies per local hour (0 to 23). Replies from before today's midnight are ignored. */
export function hourBuckets(replies: readonly ReplyTime[], now: Date = new Date()): HourBucket[] {
  const buckets: HourBucket[] = Array.from({ length: 24 }, () => ({ local: 0, cloud: 0 }));
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  for (const reply of replies) {
    const at = new Date(reply.at);
    if (Number.isNaN(at.getTime()) || at < midnight || at > now) continue;
    const bucket = buckets[at.getHours()];
    if (!bucket) continue;
    if (reply.cloud) bucket.cloud += 1;
    else bucket.local += 1;
  }
  return buckets;
}

/** Start of today on this PC, as the ISO time `reply_times` expects. */
export function startOfToday(now: Date = new Date()): string {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return midnight.toISOString();
}

export function greeting(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 5) return "Good night.";
  if (hour < 12) return "Good morning.";
  if (hour < 18) return "Good afternoon.";
  return "Good evening.";
}

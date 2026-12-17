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

/** Today's replies on Home's "Today" callout (v1.2.5). */
export interface TodaySpan {
  count: number;
  /** The first and last reply today, or null when there were none. */
  first: Date | null;
  last: Date | null;
}

/**
 * How many replies were written today and when the first and last came.
 * Real clock times, not a duration: v1.2.4 showed the number of hours of the
 * day that had a reply ("1 active hour"), which read like time spent.
 */
export function todaySpan(replies: readonly ReplyTime[], now: Date = new Date()): TodaySpan {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let count = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  for (const reply of replies) {
    const at = new Date(reply.at);
    if (Number.isNaN(at.getTime()) || at < midnight || at > now) continue;
    count += 1;
    if (!first || at < first) first = at;
    if (!last || at > last) last = at;
  }
  return { count, first, last };
}

/** A clock time on this PC, 24-hour: "09:05". */
export function clockTime(at: Date): string {
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** The line under the reply count: "at 17:55", or "17:55 to 18:40" once there are several. */
export function spanLine(span: TodaySpan): string {
  if (!span.first || !span.last) return "";
  const first = clockTime(span.first);
  const last = clockTime(span.last);
  return span.count === 1 || first === last ? `at ${first}` : `${first} to ${last}`;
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

/** Midnight, `daysAgo` days before `now`, on this PC. */
export function startOfDay(now: Date, daysAgo: number): Date {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - daysAgo);
  return day;
}

/** One day of "This week" on Home (v1.2.3). */
export interface DayBucket {
  /** Midnight at the start of the day, on this PC. */
  day: Date;
  local: number;
  cloud: number;
  /** Chats started this day. */
  chats: number;
  /** Notes written this day (not counting ones now in the trash). */
  notes: number;
}

/** How many days "This week" shows, today last. */
export const WEEK_DAYS = 7;

/**
 * Counts the last seven days, today last: replies (split local and cloud),
 * chats started and notes written. Times that fail to parse or fall outside
 * the week are ignored.
 */
export function weekBuckets(
  replies: readonly ReplyTime[],
  chatTimes: readonly string[],
  noteTimes: readonly string[],
  now: Date = new Date(),
): DayBucket[] {
  const days: DayBucket[] = Array.from({ length: WEEK_DAYS }, (_, i) => ({
    day: startOfDay(now, WEEK_DAYS - 1 - i),
    local: 0,
    cloud: 0,
    chats: 0,
    notes: 0,
  }));
  const first = days[0]?.day;
  const indexOf = (iso: string): number => {
    const at = new Date(iso);
    if (!first || Number.isNaN(at.getTime()) || at < first || at > now) return -1;
    // Calendar days, not 24-hour blocks, so a clock change cannot shift a reply.
    let i = days.length - 1;
    while (i > 0 && at < (days[i]?.day ?? at)) i -= 1;
    return i;
  };
  for (const reply of replies) {
    const day = days[indexOf(reply.at)];
    if (!day) continue;
    if (reply.cloud) day.cloud += 1;
    else day.local += 1;
  }
  for (const iso of chatTimes) {
    const day = days[indexOf(iso)];
    if (day) day.chats += 1;
  }
  for (const iso of noteTimes) {
    const day = days[indexOf(iso)];
    if (day) day.notes += 1;
  }
  return days;
}

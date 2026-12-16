import { count } from "../chat/format";
import type { DayBucket } from "./dial";

/** The tallest cell in a row fills this many pixels. */
const MAX_BAR = 34;

/**
 * "This week" on Home (v1.2.3): the last seven days of replies, chats
 * started and notes written, from what Kelume really stored. Today is
 * marked and matches the dial's ring. A real table underneath, so a screen
 * reader gets the same numbers as the bars.
 */
export function WeekStrip({ days, loaded }: { days: DayBucket[]; loaded: boolean }) {
  const rows: { label: string; value: (d: DayBucket) => number; kind: "replies" | "chats" | "notes" }[] = [
    { label: "Replies", value: (d) => d.local + d.cloud, kind: "replies" },
    { label: "Chats", value: (d) => d.chats, kind: "chats" },
    { label: "Notes", value: (d) => d.notes, kind: "notes" },
  ];
  const total = (value: (d: DayBucket) => number) => days.reduce((sum, d) => sum + value(d), 0);
  const quiet = loaded && rows.every((r) => total(r.value) === 0);
  const todayIndex = days.length - 1;
  return (
    <section className="week" aria-labelledby="week-title">
      <h2 id="week-title" className="tab-title">
        This week
      </h2>
      <table className="week-table">
        <thead>
          <tr>
            <td />
            {days.map((d, i) => (
              <th key={d.day.toISOString()} scope="col" className="mono" data-today={i === todayIndex || undefined}>
                {i === todayIndex ? "Today" : d.day.toLocaleDateString("en-GB", { weekday: "short" })}
              </th>
            ))}
            <th scope="col" className="mono week-total">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const peak = Math.max(1, ...days.map(row.value));
            return (
              <tr key={row.kind} data-kind={row.kind}>
                <th scope="row" className="mono">
                  {row.label}
                </th>
                {days.map((d, i) => {
                  const n = row.value(d);
                  return (
                    <td key={d.day.toISOString()} data-today={i === todayIndex || undefined}>
                      <span className="week-cell">
                        <span
                          className="week-bar"
                          data-empty={n === 0 || undefined}
                          style={{ height: n === 0 ? 2 : Math.max(4, Math.round((n / peak) * MAX_BAR)) }}
                          aria-hidden="true"
                        >
                          {row.kind === "replies" && d.cloud > 0 && n > 0 && (
                            <span className="week-bar-cloud" style={{ height: `${String((d.cloud / n) * 100)}%` }} />
                          )}
                        </span>
                        <span className="week-n mono">{n === 0 ? "·" : count(n)}</span>
                      </span>
                    </td>
                  );
                })}
                <td className="week-total mono">{count(total(row.value))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="week-foot mono hint">
        {quiet
          ? "A quiet week so far. Replies, chats and notes appear here as you work."
          : "Replies written · chats started · notes created. Ice marks cloud replies."}
      </p>
    </section>
  );
}

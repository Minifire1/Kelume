import { useMemo, useState } from "react";

import { diffText, type DiffRow } from "./diff";

interface Text {
  title: string;
  body: string;
}

/** Two versions of a note as one text: what went is struck out, what came is marked. */
export function NoteDiff({ before, after }: { before: Text; after: Text }) {
  const rows = useMemo(() => diffText(before.body, after.body), [before.body, after.body]);
  if (rows.length === 0 && before.title === after.title) return <p className="hint">No differences.</p>;
  return (
    <div className="diff">
      {before.title !== after.title && (
        <p className="diff-title">
          <span className="label">Title</span> <del>{before.title}</del> <ins>{after.title}</ins>
        </p>
      )}
      {rows.length > 0 && (
        <div className="diff-text mono">
          {rows.map((row, i) => (
            <Row key={i} row={row} />
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ row }: { row: DiffRow }) {
  const [open, setOpen] = useState(false);
  if (row.kind === "skipped") {
    if (open) return row.rows.map((r, i) => <Row key={i} row={r} />);
    const count = row.rows.length;
    return (
      <button
        type="button"
        className="diff-skipped"
        onClick={() => {
          setOpen(true);
        }}
      >
        Show {count} unchanged lines
      </button>
    );
  }
  const Line = row.kind === "added" ? "ins" : row.kind === "removed" ? "del" : "span";
  return (
    <Line className={`diff-line diff-${row.kind}`}>
      {row.parts.map((part, i) => (part.changed ? <mark key={i}>{part.text}</mark> : part.text))}
      {row.parts.every((p) => !p.text) && "\u00a0"}
    </Line>
  );
}

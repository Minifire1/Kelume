import { useState } from "react";

import type { Conversation } from "../api/client";
import {
  DEFAULT_VIEW,
  RANGE_LABELS,
  SORT_LABELS,
  isFiltered,
  modelChoices,
  type DateRange,
  type ListView,
  type SortKey,
} from "./listView";

interface Props {
  conversations: Conversation[];
  view: ListView;
  onView: (view: ListView) => void;
  /** How many conversations the filters leave. */
  shown: number;
}

/** Sort order plus the date and model filters of the conversation list. */
export function ChatListSort({ conversations, view, onView, shown }: Props) {
  const [open, setOpen] = useState(false);
  const models = modelChoices(conversations);
  const filtered = isFiltered(view);
  // A model that no conversation uses any more cannot stay selected unseen.
  const hasModel =
    view.model === "" || models.some((m) => m.key === view.model);
  const summary = [
    view.sort !== "recent" ? SORT_LABELS[view.sort] : "",
    view.range !== "any" ? RANGE_LABELS[view.range] : "",
    view.model !== ""
      ? (models.find((m) => m.key === view.model)?.label ?? "")
      : "",
  ].filter(Boolean);
  return (
    <div className="list-sort">
      <button
        type="button"
        className="list-sort-toggle link-button"
        aria-expanded={open}
        aria-controls="list-sort-panel"
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        <span aria-hidden="true">{open ? "▾" : "▸"} </span>Sort and filter
        {summary.length > 0 && (
          <span className="mono"> · {summary.join(" · ")}</span>
        )}
      </button>
      {open && (
        <div
          id="list-sort-panel"
          className="list-sort-panel"
          role="group"
          aria-label="Sort and filter conversations"
        >
          <label className="list-sort-field">
            <span className="label">Sort</span>
            <select
              className="field"
              value={view.sort}
              onChange={(e) => {
                onView({ ...view, sort: e.target.value as SortKey });
              }}
            >
              {Object.entries(SORT_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="list-sort-field">
            <span className="label">Date</span>
            <select
              className="field"
              value={view.range}
              onChange={(e) => {
                onView({ ...view, range: e.target.value as DateRange });
              }}
            >
              {Object.entries(RANGE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="list-sort-field">
            <span className="label">Model</span>
            <select
              className="field"
              value={hasModel ? view.model : ""}
              onChange={(e) => {
                onView({ ...view, model: e.target.value });
              }}
            >
              <option value="">All models</option>
              {models.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {filtered && (
        <p className="list-sort-note hint" role="status">
          {shown} of {conversations.length} shown.{" "}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              onView({ ...DEFAULT_VIEW, sort: view.sort });
            }}
          >
            Clear filters
          </button>
        </p>
      )}
    </div>
  );
}

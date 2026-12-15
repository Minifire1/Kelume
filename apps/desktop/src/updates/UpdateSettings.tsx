import { useEffect, useRef, useState } from "react";

import { api, toUiError, type Preferences, type UiError } from "../api/client";
import { shortDate } from "../chat/format";
import type { UpdateCheck } from "./useUpdates";

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
  update: UpdateCheck;
  onShowWhatsNew: () => void;
  /** Changes when the status bar sends the user here: scroll in and focus. */
  focusSeq: number;
}

/** Settings › Updates: the check's switch, its result, and "What's new". */
export function UpdateSettings({ prefs, onPreferencesSaved, update, onShowWhatsNew, focusSeq }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const shown = pending ?? prefs.updateCheck;
  const { status, checking, checkNow } = update;

  useEffect(() => {
    const target = heading.current;
    if (focusSeq === 0 || !target) return;
    // Scroll only the section's own scroller: scrollIntoView would also
    // shift the window's fixed layout.
    const scroller = target.closest(".shell-main");
    if (scroller) {
      const offset = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      scroller.scrollTop += offset - 24;
    }
    target.focus({ preventScroll: true });
  }, [focusSeq]);

  async function choose(enabled: boolean) {
    setPending(enabled);
    setError(null);
    try {
      onPreferencesSaved(await api.setUpdateCheck(enabled));
    } catch (e) {
      setError(toUiError(e));
    } finally {
      setPending(null);
    }
  }

  function openPage(version: string | null) {
    setLinkError(null);
    api.openReleasePage(version).catch((e: unknown) => {
      setLinkError(toUiError(e).message);
    });
  }

  return (
    <div className="group" id="settings-updates">
      <h2 className="group-title" tabIndex={-1} ref={heading}>
        Updates
      </h2>
      <fieldset className="segmented" disabled={pending !== null}>
        <legend>Check for new versions</legend>
        <label className="segment">
          <input
            type="radio"
            name="update-check"
            checked={shown}
            onChange={() => void choose(true)}
          />
          <span>Automatically</span>
        </label>
        <label className="segment">
          <input
            type="radio"
            name="update-check"
            checked={!shown}
            onChange={() => void choose(false)}
          />
          <span>Only when I ask</span>
        </label>
      </fieldset>
      <p className="hint">
        {shown
          ? "When Kelume starts, and twice a day while it is open, it asks GitHub for the latest release. The request carries nothing about you, this PC or your data. Kelume never downloads or installs anything by itself."
          : "Kelume does not contact GitHub unless you press Check now."}
      </p>
      {error && (
        <p className="notice-error" role="alert">
          The setting could not be saved: {error.message}
        </p>
      )}

      <p className="update-state" aria-live="polite" data-available={status?.available ?? false}>
        {stateText(status, checking)}
      </p>
      <div className="inline-form">
        <button type="button" className="button" onClick={checkNow} disabled={checking}>
          {checking ? "Checking…" : "Check now"}
        </button>
        {status?.available && status.latest && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              openPage(status.latest);
            }}
          >
            Get Kelume {status.latest}
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={onShowWhatsNew}>
          What's new in {status?.current ?? "this version"}
        </button>
      </div>
      {linkError && (
        <p className="notice-error" role="alert">
          {linkError}
        </p>
      )}
    </div>
  );
}

function stateText(status: UpdateCheck["status"], checking: boolean): string {
  if (!status || (checking && !status.checkedAt)) return checking ? "Checking for a new version…" : "";
  const when = status.checkedAt ? ` Checked ${shortDate(status.checkedAt)}.` : "";
  if (status.error) return `The check did not work: ${status.error}`;
  if (!status.checkedAt) return `Kelume ${status.current}. Not checked since Kelume started.`;
  if (status.available && status.latest) {
    const published = status.publishedAt ? `, published ${longDate(status.publishedAt)}` : "";
    return `Kelume ${status.latest} is available${published}. You have ${status.current}. Install the .msi from the release page over this version; your data stays as it is.`;
  }
  if (!status.latest) return `No release is published yet.${when}`;
  return `Kelume ${status.current} is the latest version.${when}`;
}

/** "20 Dec 2026" */
function longDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "recently";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

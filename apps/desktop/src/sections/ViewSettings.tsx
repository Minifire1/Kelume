import { useState } from "react";

import { api, toUiError, type Preferences, type TextSize, type UiError } from "../api/client";
import { stepZoom, TEXT_SIZES, ZOOM_DEFAULT, ZOOM_MAX, ZOOM_MIN } from "../shell/view";

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
}

const HINTS: Record<TextSize, string> = {
  small: "Text at 87.5%. Fits more on screen.",
  default: "Text at 100%.",
  large: "Text at 112.5%.",
  larger: "Text at 125%. Easier to read from a distance.",
};

/** Settings › Appearance › Text size and Zoom. */
export function ViewSettings({ prefs, onPreferencesSaved }: Props) {
  const [error, setError] = useState<UiError | null>(null);
  const [pending, setPending] = useState<TextSize | null>(null);
  const shown = pending ?? prefs.textSize;
  const zoom = prefs.zoom;

  async function chooseSize(next: TextSize) {
    setPending(next);
    setError(null);
    try {
      onPreferencesSaved(await api.setTextSize(next));
    } catch (e) {
      setError(toUiError(e));
    } finally {
      setPending(null);
    }
  }

  async function changeZoom(next: number) {
    setError(null);
    try {
      onPreferencesSaved({ ...prefs, zoom: await api.setZoom(next) });
    } catch (e) {
      setError(toUiError(e));
    }
  }

  return (
    <div className="view-settings" role="group" aria-labelledby="text-size-title">
      <p className="label motion-label" id="text-size-title">
        Text size and zoom
      </p>
      <fieldset className="segmented" disabled={pending !== null}>
        <legend>Text size</legend>
        {TEXT_SIZES.map((option) => (
          <label key={option.id} className="segment">
            <input
              type="radio"
              name="text-size"
              value={option.id}
              checked={shown === option.id}
              onChange={() => void chooseSize(option.id)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
      <p className="hint">{HINTS[shown]}</p>
      <div className="zoom-row" role="group" aria-label="Zoom">
        <button
          type="button"
          className="button"
          aria-label="Zoom out"
          disabled={zoom <= ZOOM_MIN}
          onClick={() => void changeZoom(stepZoom(zoom, -1))}
        >
          −
        </button>
        <span className="zoom-value" aria-live="polite">
          {zoom}%
        </span>
        <button
          type="button"
          className="button"
          aria-label="Zoom in"
          disabled={zoom >= ZOOM_MAX}
          onClick={() => void changeZoom(stepZoom(zoom, 1))}
        >
          +
        </button>
        <button type="button" className="button" disabled={zoom === ZOOM_DEFAULT} onClick={() => void changeZoom(ZOOM_DEFAULT)}>
          Reset zoom
        </button>
      </div>
      <p className="hint">Zoom scales everything, pictures too. Ctrl + mouse wheel, Ctrl + plus and minus, and Ctrl+0 do the same anywhere.</p>
      {error && (
        <p className="notice-error" role="alert">
          That could not be saved: {error.message}
        </p>
      )}
    </div>
  );
}

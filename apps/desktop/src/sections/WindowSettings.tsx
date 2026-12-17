import { useState } from "react";

import { api, toUiError, type Preferences, type UiError } from "../api/client";

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
}

/** Settings › Window (v1.2.5): what the close button does. */
export function WindowSettings({ prefs, onPreferencesSaved }: Props) {
  const [error, setError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState(false);

  async function toggle(enabled: boolean) {
    setError(null);
    setSaving(true);
    try {
      onPreferencesSaved(await api.setCloseToTray(enabled));
    } catch (e) {
      setError(toUiError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="group">
      <h2 className="group-title">Window</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={prefs.closeToTray}
          disabled={saving}
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>Close to tray</span>
      </label>
      <p className="hint">
        The close button hides Kelume to the notification area instead of quitting. Click the tray icon to bring it
        back; Quit Kelume in its menu still quits. A reply being written keeps going while Kelume is hidden.
      </p>
      {error && (
        <p className="notice-error" role="alert">
          That could not be saved: {error.message}
        </p>
      )}
    </div>
  );
}

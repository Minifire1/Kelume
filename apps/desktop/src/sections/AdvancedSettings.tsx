import { useState } from "react";

import { api, toUiError, type Behaviours, type Preferences, type UiError } from "../api/client";

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
}

const SWITCHES: { key: keyof Behaviours; label: string; hint: string }[] = [
  {
    key: "idleAnimation",
    label: "Idle animation",
    hint: "While a model is loaded, its light keeps a slow movement instead of coming to rest. It still stops under Reduced motion and while Kelume is hidden.",
  },
  {
    key: "soundVariation",
    label: "Sound variation",
    hint: "Each sound varies slightly in pitch, brightness and timing every time it plays.",
  },
  {
    key: "replyNotice",
    label: "Reply notice",
    hint: "A small notice when a reply finishes while Chat is not on screen. Select it to open the chat.",
  },
];

/** Settings › Appearance › Advanced: small behaviours that can be switched off. Folded away by default. */
export function AdvancedSettings({ prefs, onPreferencesSaved }: Props) {
  const [error, setError] = useState<UiError | null>(null);

  async function toggle(key: keyof Behaviours, value: boolean) {
    setError(null);
    try {
      onPreferencesSaved(await api.setBehaviours({ ...prefs.behaviours, [key]: value }));
    } catch (e) {
      setError(toUiError(e));
    }
  }

  return (
    <details className="advanced-settings">
      <summary>Advanced</summary>
      <ul className="advanced-list">
        {SWITCHES.map((item) => (
          <li key={item.key}>
            <label className="check">
              <input
                type="checkbox"
                checked={prefs.behaviours[item.key]}
                onChange={(e) => void toggle(item.key, e.target.checked)}
              />
              <span>{item.label}</span>
            </label>
            <p className="hint">{item.hint}</p>
          </li>
        ))}
      </ul>
      {error && (
        <p className="notice-error" role="alert">
          That could not be saved: {error.message}
        </p>
      )}
    </details>
  );
}

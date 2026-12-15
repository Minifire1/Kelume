import { useEffect, useRef, useState } from "react";

import { api, toUiError, type ColorSet, type CustomColors, type Preferences, type UiError } from "../api/client";
import {
  PRESETS,
  ROLES,
  applyColors,
  contrastIssues,
  currentMode,
  emptyColorSet,
  isHex,
  resolve,
  type ColorMode,
  type ColorRole,
  type RoleInfo,
} from "../shell/colors";

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
}

const SAVE_DELAY_MS = 500;

/**
 * Settings > Appearance > Colors (v1.2.1). Edits the colours of the mode on
 * screen (light and dark are saved separately). Changes show at once;
 * they are saved a moment after the last one.
 */
export function ColorSettings({ prefs, onPreferencesSaved }: Props) {
  const mode: ColorMode = prefs.theme === "light" ? "light" : prefs.theme === "dark" ? "dark" : currentMode();
  const [draft, setDraft] = useState<CustomColors>(prefs.colors);
  const [error, setError] = useState<UiError | null>(null);
  const timer = useRef<number | null>(null);
  const unsaved = useRef<CustomColors | null>(null);
  const saved = useRef(onPreferencesSaved);
  useEffect(() => {
    saved.current = onPreferencesSaved;
  });

  async function flush() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const colors = unsaved.current;
    unsaved.current = null;
    if (!colors) return;
    try {
      saved.current(await api.setColors(colors));
      setError(null);
    } catch (e) {
      setError(toUiError(e));
    }
  }

  // Leaving Settings with a change still waiting saves it.
  useEffect(
    () => () => {
      void flush();
    },
    [],
  );

  function change(next: CustomColors) {
    setDraft(next);
    applyColors(next, currentMode());
    unsaved.current = next;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  function setRole(role: ColorRole, value: string | null) {
    change({ ...draft, [mode]: { ...draft[mode], [role]: value } });
  }

  const set = draft[mode];
  const shown = resolve(set, mode);
  const issues = contrastIssues(set, mode);
  const isDefault = Object.values(draft.dark).concat(Object.values(draft.light)).every((v) => v === null);
  const label = (role: ColorRole) => ROLES.find((r) => r.role === role)?.label ?? role;

  return (
    <div className="colors" role="group" aria-labelledby="colors-title">
      <p className="label motion-label" id="colors-title">
        Colors
      </p>
      <p className="hint">
        Change each color on its own. These are the {mode} mode colors; {mode === "dark" ? "light" : "dark"} mode keeps
        its own set.
      </p>

      <div className="color-presets" role="group" aria-label="Ready-made color sets">
        {PRESETS.map((preset) => (
          <button key={preset.id} type="button" className="button color-preset" onClick={() => { change(preset.colors); }}>
            <span
              className="color-preset-dot"
              style={{ background: resolve(preset.colors[mode], mode).accent }}
              aria-hidden="true"
            />
            {preset.name}
          </button>
        ))}
      </div>

      <div className="color-rows">
        {ROLES.filter((r) => r.group === "main").map((info) => (
          <ColorRow key={info.role} info={info} value={shown[info.role]} custom={set[info.role]} onChange={setRole} />
        ))}
      </div>
      <details className="color-more">
        <summary>More colors</summary>
        <div className="color-rows">
          {ROLES.filter((r) => r.group === "more").map((info) => (
            <ColorRow key={info.role} info={info} value={shown[info.role]} custom={set[info.role]} onChange={setRole} />
          ))}
        </div>
      </details>

      {issues.length > 0 && (
        <ul className="color-issues" role="status">
          {issues.map((issue) => (
            <li key={issue.role}>
              {label(issue.role)}: hard to read on {label(issue.on).toLowerCase()} (contrast {issue.ratio.toFixed(1)}:1;
              4.5:1 or more is comfortable).
            </li>
          ))}
        </ul>
      )}

      <div className="inline-form">
        <button type="button" className="button" disabled={isDefault} onClick={() => { change({ dark: emptyColorSet(), light: emptyColorSet() }); }}>
          Reset all colors
        </button>
      </div>
      {error && (
        <p className="notice-error" role="alert">
          The colors could not be saved: {error.message}
        </p>
      )}
    </div>
  );
}

function ColorRow({
  info,
  value,
  custom,
  onChange,
}: {
  info: RoleInfo;
  value: string;
  custom: ColorSet[ColorRole];
  onChange: (role: ColorRole, value: string | null) => void;
}) {
  // What is being typed, until the box is left; otherwise the colour in use.
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? value;
  const bad = !isHex(text);

  return (
    <div className="color-row">
      <input
        type="color"
        className="color-swatch"
        aria-label={`${info.label} color`}
        value={value}
        onChange={(e) => { onChange(info.role, e.target.value); }}
      />
      <div className="color-name">
        <span>{info.label}</span>
        <span className="hint">{info.hint}</span>
      </div>
      <input
        className="field color-hex"
        aria-label={`${info.label} hex code`}
        aria-invalid={bad}
        value={text}
        maxLength={7}
        spellCheck={false}
        onChange={(e) => {
          setTyped(e.target.value);
          if (isHex(e.target.value)) onChange(info.role, e.target.value.toLowerCase());
        }}
        onBlur={() => {
          setTyped(null);
        }}
      />
      <button
        type="button"
        className="button button-quiet"
        disabled={custom === null}
        aria-label={`Reset ${info.label}`}
        onClick={() => { onChange(info.role, null); }}
      >
        Reset
      </button>
    </div>
  );
}

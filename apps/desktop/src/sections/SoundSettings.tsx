import { useEffect, useRef, useState } from "react";

import { api, toUiError, type Preferences, type SoundPreferences, type UiError } from "../api/client";
import { configureSound, playSound, SOUNDS } from "../sound";

const SAVE_DELAY_MS = 350;

interface Props {
  prefs: Preferences;
  onPreferencesSaved: (prefs: Preferences) => void;
}

/** Settings › Appearance › Sound: on or off, how loud, and each sound to hear. */
export function SoundSettings({ prefs, onPreferencesSaved }: Props) {
  const [error, setError] = useState<UiError | null>(null);
  /** The volume while the slider moves; saved when it is let go. */
  const [dragging, setDragging] = useState<number | null>(null);
  const saving = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const { enabled, volume } = prefs.sound;
  const shownVolume = dragging ?? volume;

  // Leaving Settings while the slider's save is waiting: save it now.
  const flush = useRef<() => void>(() => undefined);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      flush.current();
    },
    [],
  );

  async function save(next: SoundPreferences) {
    const seq = ++saving.current;
    setError(null);
    configureSound(next);
    try {
      const saved = await api.setSound(next);
      if (seq === saving.current) {
        onPreferencesSaved(saved);
        setDragging(null);
      }
    } catch (e) {
      configureSound(prefs.sound);
      if (seq === saving.current) {
        setError(toUiError(e));
        setDragging(null);
      }
    }
  }

  return (
    <div className="sound-settings" role="group" aria-labelledby="sound-title">
      <p className="label motion-label" id="sound-title">
        Sound
      </p>
      <fieldset className="segmented">
        <legend>Interface sounds</legend>
        <label className="segment">
          <input
            type="radio"
            name="sound"
            checked={enabled}
            // Played by hand: the sound engine was still off when this was pressed.
            data-sound="none"
            onChange={() => {
              void save({ enabled: true, volume: volume || 60 }).then(() => {
                playSound("toggleOn");
              });
            }}
          />
          <span>On</span>
        </label>
        <label className="segment">
          <input
            type="radio"
            name="sound"
            checked={!enabled}
            data-sound="none"
            onChange={() => void save({ enabled: false, volume })}
          />
          <span>Off</span>
        </label>
      </fieldset>
      <p className="hint">
        Soft sounds when you press, switch, send and when a reply is done. Made by Kelume as they play, from one warm
        scale. Never on hover or while you type, and silent while Kelume is minimised.
      </p>

      {enabled && (
        <>
          <div className="sound-volume">
            <label htmlFor="sound-volume">Volume</label>
            <input
              id="sound-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={shownVolume}
              data-sound="none"
              aria-valuetext={`${String(shownVolume)}%`}
              onChange={(e) => {
                const next = Number(e.currentTarget.value);
                setDragging(next);
                configureSound({ enabled: true, volume: next });
                // Saved a moment after the slider stops, not on every step.
                window.clearTimeout(timer.current);
                flush.current = () => {
                  flush.current = () => undefined;
                  void save({ enabled: true, volume: next });
                };
                timer.current = window.setTimeout(() => {
                  flush.current();
                }, SAVE_DELAY_MS);
              }}
              onPointerUp={() => {
                playSound("tap");
              }}
              onKeyUp={() => {
                playSound("tap");
              }}
            />
            <span className="sound-volume-value" aria-hidden="true">
              {shownVolume}%
            </span>
          </div>

          <p className="hint sound-samples-title" id="sound-samples-title">
            Hear each sound
          </p>
          <div className="sound-samples" role="group" aria-labelledby="sound-samples-title">
            {SOUNDS.map((s) => (
              <button
                key={s.name}
                type="button"
                className="button sound-sample"
                data-sound={s.name}
                title={s.when}
              >
                {s.label}
              </button>
            ))}
          </div>
        </>
      )}

      {error && (
        <p className="notice-error" role="alert">
          The sound setting could not be saved: {error.message}
        </p>
      )}
    </div>
  );
}

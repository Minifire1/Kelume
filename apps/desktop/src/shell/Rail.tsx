import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { NucleusView } from "../living/Nucleus";
import type { ModelState } from "../living/nucleusDraw";
import { SECTIONS, type SectionId } from "./sections";

interface Props {
  current: SectionId;
  onSelect: (id: SectionId) => void;
  /** The running version, shown vertically at the foot of the rail. */
  version: string | undefined;
  /** What the model is doing, shown by the Nucleus. */
  state: ModelState;
  cloud: boolean;
}

const ICONS: Record<SectionId, ReactNode> = {
  home: <path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  notes: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M15 3v4h4M9 12h7M9 16h5" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
    </>
  ),
};

/**
 * The section rail: the Kelume mark in a cell aligned with the top bar's
 * ruler, the sections, and Settings at the foot. A slanted light (the
 * "filament") glides to the current section.
 */
export function Rail({ current, onSelect, version, state, cloud }: Props) {
  const items = useRef(new Map<SectionId, HTMLButtonElement>());
  const [filamentTop, setFilamentTop] = useState<number | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const button = items.current.get(current);
      if (button) setFilamentTop(button.offsetTop + (button.offsetHeight - 40) / 2);
    };
    place();
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
    };
  }, [current]);

  const button = (id: SectionId) => {
    const section = SECTIONS.find((s) => s.id === id);
    if (!section) return null;
    const shortcuts = [section.key, section.alias].filter(Boolean).map((k) => `Control+${k?.toUpperCase() ?? ""}`);
    return (
      <button
        key={id}
        type="button"
        className="rail-item"
        aria-current={id === current ? "page" : undefined}
        aria-keyshortcuts={shortcuts.join(" ")}
        ref={(el) => {
          if (el) items.current.set(id, el);
          else items.current.delete(id);
        }}
        onClick={() => {
          onSelect(id);
        }}
      >
        <svg className="rail-icon" viewBox="0 0 24 24" aria-hidden="true">
          {ICONS[id]}
        </svg>
        <span>{section.label}</span>
        <span className="rail-tip mono" aria-hidden="true">
          Ctrl {section.key.toUpperCase()}
        </span>
      </button>
    );
  };

  return (
    <aside className="rail">
      {filamentTop !== null && <span className="rail-filament" style={{ top: filamentTop }} aria-hidden="true" />}
      <div className="rail-mark" aria-hidden="true">
        <NucleusView state={state} cloud={cloud} size={30} />
      </div>
      <nav aria-label="Sections" className="rail-nav">
        <ul className="rail-list">
          <li>{button("home")}</li>
          <li className="rail-tick" aria-hidden="true" />
          <li>{button("chat")}</li>
          <li className="rail-tick" aria-hidden="true" />
          <li>{button("notes")}</li>
          <li className="rail-spacer" aria-hidden="true" />
          {version && (
            <li className="rail-version mono" aria-hidden="true">
              Kelume <b>◆</b> v{version}
            </li>
          )}
          <li>{button("settings")}</li>
        </ul>
      </nav>
    </aside>
  );
}

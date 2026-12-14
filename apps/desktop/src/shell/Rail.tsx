import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { SECTIONS, type SectionId } from "./sections";

interface Props {
  current: SectionId;
  onSelect: (id: SectionId) => void;
  /** The running version, shown vertically at the foot of the rail. */
  version: string | undefined;
}

const ICONS: Record<SectionId, ReactNode> = {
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
 * The section rail: the OMNIA mark in a cell aligned with the top bar's
 * ruler, the sections, and Settings at the foot. A slanted light (the
 * "filament") glides to the current section.
 */
export function Rail({ current, onSelect, version }: Props) {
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
    const shortcuts = [section.key, section.alias].filter(Boolean).map((k) => `Control+${k ?? ""}`);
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
          Ctrl {section.key}
        </span>
      </button>
    );
  };

  return (
    <aside className="rail">
      {filamentTop !== null && <span className="rail-filament" style={{ top: filamentTop }} aria-hidden="true" />}
      <div className="rail-mark" aria-hidden="true">
        <OrbitMark />
      </div>
      <nav aria-label="Sections" className="rail-nav">
        <ul className="rail-list">
          <li>{button("chat")}</li>
          <li className="rail-tick" aria-hidden="true" />
          <li>{button("notes")}</li>
          <li className="rail-spacer" aria-hidden="true" />
          {version && (
            <li className="rail-version mono" aria-hidden="true">
              OMNIA <b>◆</b> v{version}
            </li>
          )}
          <li>{button("settings")}</li>
        </ul>
      </nav>
    </aside>
  );
}

/** Static OMNIA mark: three arcs around a diamond. The living Nucleus replaces it in block 3. */
function OrbitMark() {
  return (
    <svg className="orbit-mark" viewBox="0 0 40 40">
      <circle cx="20" cy="20" r="17" className="orbit-ring" />
      <path d="M20 3a17 17 0 0 1 14.7 8.5" className="orbit-arc" />
      <path d="M34.7 28.5A17 17 0 0 1 20 37" className="orbit-arc" />
      <path d="M5.3 28.5A17 17 0 0 1 5.3 11.5" className="orbit-arc" />
      <path d="M20 13l7 7-7 7-7-7z" className="orbit-core" />
    </svg>
  );
}

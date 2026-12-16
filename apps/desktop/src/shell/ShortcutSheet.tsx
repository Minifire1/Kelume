import { useEffect, useRef } from "react";

import { SHORTCUT_GROUPS } from "./shortcuts";

/** F1 or Ctrl+/: every keyboard shortcut, grouped by where it works (v1.2.3). */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="palette shortcut-sheet"
      aria-labelledby="shortcut-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="palette-field shortcut-sheet-head">
        <h2 id="shortcut-sheet-title" className="label">
          Keyboard shortcuts
        </h2>
        <button type="button" className="shortcut-sheet-close" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
      <div className="shortcut-sheet-body">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} className="shortcut-group" aria-label={group.title}>
            <h3 className="shortcut-group-title mono">{group.title}</h3>
            <dl>
              {group.shortcuts.map((s) => (
                <div key={`${group.title}-${s.does}`} className="shortcut-row">
                  <dt>{s.does}</dt>
                  <dd>
                    {s.keys.map((k, i) => (
                      <span key={k}>
                        {i > 0 && <span className="shortcut-or"> or </span>}
                        <kbd>{k}</kbd>
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="palette-foot mono hint">Ctrl+K lists every command, with its shortcut when it has one.</p>
    </dialog>
  );
}

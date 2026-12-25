import { useState } from "react";

import { api, toUiError, type ImportPreview, type ImportProgress, type ImportResult } from "../api/client";
import { announceChanged } from "../organize/undo";

interface Props {
  onClose: () => void;
}

type Step =
  | { kind: "start" }
  | { kind: "choosing" }
  | { kind: "found"; preview: ImportPreview }
  | { kind: "importing"; progress: ImportProgress | null }
  | { kind: "done"; result: ImportResult };

function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/**
 * Bringing in an Obsidian vault or any folder of Markdown files (v1.4.3):
 * pick it, see what is in it, then import. The folder is only read, and
 * everything lands in one new folder.
 */
export function ImportView({ onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: "start" });
  const [error, setError] = useState<string | null>(null);
  const busy = step.kind === "choosing" || step.kind === "importing";

  async function choose() {
    setError(null);
    const before = step;
    setStep({ kind: "choosing" });
    try {
      const preview = await api.chooseImportFolder();
      setStep(preview ? { kind: "found", preview } : before);
    } catch (e) {
      setError(toUiError(e).message);
      setStep({ kind: "start" });
    }
  }

  async function run() {
    setError(null);
    setStep({ kind: "importing", progress: null });
    try {
      const result = await api.importNotes((progress) => {
        setStep({ kind: "importing", progress });
      });
      setStep({ kind: "done", result });
    } catch (e) {
      setError(toUiError(e).message);
      setStep({ kind: "start" });
    }
    // Also after a failure: part of it may be in.
    announceChanged("note", []);
  }

  return (
    <section className="trash import" aria-labelledby="import-heading">
      <div className="trash-head">
        <div>
          <span className="label">Notes</span>
          <h2 id="import-heading" className="chat-title">
            Import
          </h2>
        </div>
        <div className="trash-head-actions">
          <button type="button" className="button button-quiet" onClick={onClose} disabled={step.kind === "importing"}>
            Close
          </button>
        </div>
      </div>
      <p className="trash-rule hint">
        Bring in an Obsidian vault or any folder of Markdown files. The folder is only read, and everything goes into one
        new notes folder, so what you have here stays as it is.
      </p>
      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}
      {step.kind === "found" && (
        <div className="import-found">
          <p className="import-name">
            {step.preview.name}
            {step.preview.obsidian && <span className="label"> Obsidian vault</span>}
          </p>
          <ul className="import-counts mono">
            <li>{count(step.preview.notes, "note")}</li>
            <li>{count(step.preview.folders, "folder")}</li>
            <li>{count(step.preview.images, "image")} (those the notes show come in)</li>
            {step.preview.otherFiles > 0 && <li>{count(step.preview.otherFiles, "other file")} left where they are</li>}
          </ul>
        </div>
      )}
      {step.kind === "importing" && (
        <p className="hint" role="status">
          {step.progress
            ? `Importing note ${String(step.progress.done + 1)} of ${String(step.progress.total)}…`
            : "Importing…"}
        </p>
      )}
      {step.kind === "done" && (
        <div className="import-found" role="status">
          <p>
            {count(step.result.notes, "note")}
            {step.result.images > 0 && ` and ${count(step.result.images, "image")}`} imported into the folder “
            {step.result.folder}”.
          </p>
          {step.result.problems.length > 0 && (
            <>
              <h3 className="label">What did not come over</h3>
              <ul className="import-problems">
                {step.result.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              {step.result.moreProblems > 0 && <p className="hint">And {count(step.result.moreProblems, "more")}.</p>}
            </>
          )}
        </div>
      )}
      <div className="import-actions">
        {step.kind === "found" && step.preview.notes > 0 && (
          <button type="button" className="button button-primary" onClick={() => void run()}>
            Import {count(step.preview.notes, "note")}
          </button>
        )}
        {step.kind === "found" && step.preview.notes === 0 && (
          <p className="hint">This folder has no Markdown files (.md).</p>
        )}
        {step.kind !== "importing" && (
          <button type="button" className="button" disabled={busy} onClick={() => void choose()}>
            {step.kind === "start" || step.kind === "choosing" ? "Choose a folder…" : "Choose another folder…"}
          </button>
        )}
      </div>
    </section>
  );
}

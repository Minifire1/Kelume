/**
 * Pictures in notes (v1.4.1). The core keeps the image; the note's Markdown
 * names it: `![alt](kelume-image:<id>)`. The rules match
 * crates/knowledge/src/images.rs.
 */
import { api } from "../api/client";

const SCHEME = "kelume-image:";
/** What the core accepts; it looks at the bytes, this only filters a paste. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** How many images stay loaded; the oldest is let go first. */
const KEPT = 40;
const loaded = new Map<string, Promise<string>>();

/** The id in `kelume-image:<id>`, or null for any other address. */
export function imageId(src: string): string | null {
  return new RegExp(`^${SCHEME}([0-9a-f]{32})$`).exec(src)?.[1] ?? null;
}

/** An address the webview can show: a kept image, or one written into the note itself. */
export function loadImage(src: string): Promise<string> {
  if (/^data:image\/(?:png|jpeg|gif|webp);/i.test(src)) return Promise.resolve(src);
  const id = imageId(src);
  if (id === null) return Promise.reject(new Error("not kept in Kelume"));
  const known = loaded.get(id);
  if (known) return known;
  const loading = api.noteImage(id);
  loaded.set(id, loading);
  loading.catch(() => loaded.delete(id));
  const oldest = loaded.keys().next().value;
  if (loaded.size > KEPT && oldest !== undefined) loaded.delete(oldest);
  return loading;
}

/** What stands in for an image that cannot be shown. Nothing is loaded from the web. */
export function missingImageText(src: string, alt: string): string {
  const name = alt.trim() || src;
  return /^https?:/i.test(src) ? `Image on the web, not loaded: ${name}` : `Image not found: ${name}`;
}

/** Files that are images, from a paste, a drop or the file picker. */
export function imageFiles(files: FileList | null | undefined): File[] {
  return [...(files ?? [])].filter((f) => IMAGE_TYPES.includes(f.type));
}

/** A name to describe the image by: the file's own, but not a clipboard's "image.png". */
export function altFor(file: File): string {
  const stem = file.name.replace(/\.[^.]*$/, "").trim();
  return /^image$/i.test(stem) ? "" : stem.replace(/[[\]\\]/g, " ");
}

function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(new Error("The image could not be read."));
    };
    reader.readAsDataURL(file);
  });
}

/** Keeps an image with a note; resolves with the address to show it by. */
export async function keepImage(noteId: string, file: File): Promise<string> {
  return api.addNoteImage(noteId, await base64(file));
}

/**
 * The images of a paste. When it also has text (cells from a spreadsheet, for
 * example) the text is what was meant, and there are none.
 */
export function pastedImages(event: ClipboardEvent): File[] {
  const data = event.clipboardData;
  return data && !data.getData("text/plain").trim() ? imageFiles(data.files) : [];
}

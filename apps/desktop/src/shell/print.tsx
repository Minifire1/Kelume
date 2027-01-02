import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { api, type ItemKind, type Printable } from "../api/client";
import { MessageBody } from "../chat/MessageBody";
import { imageId, loadImage } from "../notes/images";
import { findLinks, outsideCode } from "../notes/wikilinks";
import { useApproval } from "../permissions/ApprovalProvider";

/**
 * Printing one chat or note, which is also how it becomes a PDF (v1.4.3):
 * the page is laid out in a sheet only the printer sees, and Windows' print
 * window offers "Save as PDF" with the place to put it.
 */
type Print = (kind: ItemKind, id: string) => Promise<void>;

const PrintContext = createContext<Print | null>(null);

export function usePrint(): Print {
  const print = useContext(PrintContext);
  if (!print) throw new Error("usePrint needs a PrintProvider");
  return print;
}

interface Sheet extends Printable {
  /** The kept images the text shows, already loaded, by address. */
  pictures: ReadonlyMap<string, string>;
}

/** Links read as their words on paper. */
function withoutBrackets(markdown: string): string {
  return outsideCode(markdown, (part) => {
    let out = "";
    let done = 0;
    for (const link of findLinks(part)) {
      const inner = part.slice(link.from + 2, link.to - 2);
      const bar = inner.indexOf("|");
      out += part.slice(done, link.from) + (bar >= 0 ? inner.slice(bar + 1) : inner);
      done = link.to;
    }
    return out + part.slice(done);
  });
}

async function loadPictures(body: string): Promise<Map<string, string>> {
  const addresses = [...new Set(body.match(/kelume-image:[0-9a-f]{32}/g) ?? [])].filter((a) => imageId(a) !== null);
  const found = await Promise.all(
    addresses.map(async (a) => [a, await loadImage(a).catch(() => null)] as const),
  );
  return new Map(found.filter((f): f is [string, string] => f[1] !== null));
}

export function PrintProvider({ children }: { children: ReactNode }) {
  const withApproval = useApproval();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const page = useRef<HTMLElement>(null);

  const print = useCallback<Print>(
    async (kind, id) => {
      const found = await withApproval(() => api.printable(kind, id));
      if (!found) return;
      const body = withoutBrackets(found.body);
      setSheet({ title: found.title, body, pictures: await loadPictures(body) });
    },
    [withApproval],
  );

  useEffect(() => {
    if (!sheet) return;
    let cancelled = false;
    function done() {
      setSheet(null);
    }
    window.addEventListener("afterprint", done);
    // The window title becomes the PDF's suggested file name.
    const title = document.title;
    document.title = sheet.title;
    const images = [...(page.current?.querySelectorAll("img") ?? [])];
    void Promise.all(images.map((i) => i.decode().catch(() => undefined))).then(() => {
      if (!cancelled) window.print();
    });
    return () => {
      cancelled = true;
      document.title = title;
      window.removeEventListener("afterprint", done);
    };
  }, [sheet]);

  return (
    <PrintContext.Provider value={print}>
      {children}
      {sheet &&
        createPortal(
          <article className="print-sheet" ref={page} aria-hidden="true">
            <h1>{sheet.title}</h1>
            <MessageBody text={sheet.body} pictures={sheet.pictures} />
          </article>,
          document.body,
        )}
    </PrintContext.Provider>
  );
}

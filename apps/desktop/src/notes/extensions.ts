import type { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { Placeholder } from "@tiptap/extensions";
import { Paragraph } from "@tiptap/extension-paragraph";
import StarterKit from "@tiptap/starter-kit";

import { NoteImage } from "./imageExtension";
import { wikiLinkExtension, type LinkHandlers } from "./linkExtension";
import { outsideCode, unescapeLinks } from "./wikilinks";

/** Tiptap takes an image alone on its line out of its paragraph; here an image is part of a line. */
const LineParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    return token.tokens?.length === 1 && token.tokens[0]?.type === "image"
      ? helpers.createNode("paragraph", undefined, helpers.parseInline(token.tokens))
      : (this.parent?.(token, helpers) ?? []);
  },
});

/**
 * The note editor's schema: Tiptap's built-in StarterKit nodes and marks,
 * read from and written back to Markdown. Links never open on click, so the
 * webview cannot be navigated away from a note.
 */
export function noteExtensions(placeholder = "", links?: LinkHandlers) {
  return [
    StarterKit.configure({
      link: { openOnClick: false, autolink: true, linkOnPaste: true },
      // Underline has no Markdown form, so it would not survive a save.
      underline: false,
      paragraph: false,
    }),
    LineParagraph,
    NoteImage,
    Markdown,
    wikiLinkExtension(links),
    Placeholder.configure({ placeholder }),
  ];
}

/**
 * The editor's text as Markdown, as it is saved. Empty paragraphs at the end
 * (StarterKit's trailing node keeps one after a final heading or code block,
 * so there is always a line to type on) are not part of the note, so trailing
 * blank lines are dropped: a note that ends in a heading saves as it was.
 * The browser types a no-break space where a plain one would collapse (for
 * example right after **bold**); it is an editing artefact, not the user's
 * text, so it is saved as a plain space.
 */
export function noteMarkdown(editor: Editor): string {
  return plainSigns(unescapeLinks(editor.getMarkdown())).replace(/\u00a0/gu, " ").replace(/\s+$/u, "");
}

/**
 * Tiptap writes every "&", "<" and ">" as an HTML entity. They are put back
 * as typed wherever Markdown reads them as themselves: not where they would
 * start an entity, a tag or a quote.
 */
export function plainSigns(markdown: string): string {
  return outsideCode(markdown, (part) =>
    part
      .replace(/&lt;(?=[\s\d=-]|$)/gm, "<")
      .replace(/^(\s*(?:(?:[-+*]|\d+[.)])\s+|>\s*)*(?:&gt;\s*)+)?(.*)$/gm, (_, quote: string | undefined, rest: string) => {
        return (quote ?? "") + rest.replace(/&gt;/g, ">");
      })
      .replace(/&amp;(?!#?\w+;)/g, "&"),
  );
}

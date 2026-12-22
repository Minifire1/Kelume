import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node } from "@tiptap/pm/model";

import { findLinks, type WikiLink } from "./wikilinks";

export interface LinkHandlers {
  /** Whether a note with this title (or title#heading) exists. */
  exists: (target: string) => boolean;
  /** Ctrl+click on a link. */
  open: (target: string) => void;
}

/** Links in the document outside code, with their positions in it. */
function linksIn(doc: Node): WikiLink[] {
  const links: WikiLink[] = [];
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    if (block.type.spec.code) return false;
    // Inline code and other leaves become spaces of the same length, so positions hold.
    let text = "";
    block.forEach((child) => {
      const code = child.marks.some((m) => m.type.spec.code);
      text += child.isText && !code ? (child.text ?? "") : "\u0000".repeat(child.nodeSize);
    });
    for (const link of findLinks(text)) links.push({ ...link, from: pos + 1 + link.from, to: pos + 1 + link.to });
    return false;
  });
  return links;
}

/**
 * `[[links]]` stay ordinary text you can edit; this keeps the editor from
 * reading formatting inside them, marks them and opens one on Ctrl+click.
 */
export function wikiLinkExtension(handlers?: LinkHandlers) {
  return Extension.create({
    name: "wikiLink",
    markdownTokenName: "wikiLink",
    markdownTokenizer: {
      name: "wikiLink",
      level: "inline",
      start: (src: string) => src.indexOf("[["),
      tokenize: (src: string) => {
        const match = /^\[\[(?!\[)(?:(?!\[\[|\]\]).)+(?:\](?=\]\]))?\]\]/.exec(src);
        return match ? { type: "wikiLink", raw: match[0] } : undefined;
      },
    },
    parseMarkdown: (token, helpers) => helpers.createTextNode(token.raw ?? ""),

    addProseMirrorPlugins() {
      if (!handlers) return [];
      return [
        new Plugin({
          props: {
            decorations: (state) =>
              DecorationSet.create(
                state.doc,
                linksIn(state.doc).map((link) => {
                  const found = handlers.exists(link.target);
                  return Decoration.inline(link.from, link.to, {
                    class: found ? "wikilink" : "wikilink wikilink-new",
                    title: found
                      ? "Ctrl+click to open this note"
                      : "No note has this title yet. Ctrl+click to create it.",
                  });
                }),
              ),
            handleClick: (view, pos, event) => {
              if (!event.ctrlKey && !event.metaKey) return false;
              const link = linksIn(view.state.doc).find((l) => pos >= l.from && pos <= l.to);
              if (!link) return false;
              handlers.open(link.target);
              return true;
            },
          },
        }),
      ];
    },
  });
}

import { Extension } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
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
    for (const link of findLinks(text)) {
      const at = pos + 1;
      links.push({
        target: link.target,
        from: at + link.from,
        to: at + link.to,
        shownFrom: at + link.shownFrom,
        shownTo: at + link.shownTo,
      });
    }
    return false;
  });
  return links;
}

/**
 * `[[links]]` are ordinary text in the document; this keeps the editor from
 * reading formatting inside them, marks them and opens one on Ctrl+click.
 * A finished link shows only its words. Its brackets are hidden, so the
 * cursor treats it as one piece: it steps over the link, typing goes beside
 * it, and Backspace or Delete next to it removes all of it.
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
          appendTransaction: (transactions, before, state) => {
            const at = state.selection.from;
            if (!state.selection.empty || !transactions.some((t) => t.selectionSet || t.docChanged)) return null;
            const link = linksIn(state.doc).find((l) => at > l.from && at < l.to);
            if (!link) return null;
            const was = before.selection.from;
            const clicked = transactions.some((t) => t.getMeta("pointer"));
            // Step over it the way the cursor was going; a click goes to the nearer end.
            let end = at - link.from < link.to - at ? link.from : link.to;
            // Landing on a hidden end from further away is landing beside the link.
            if (!clicked && was <= link.from) end = at <= link.shownFrom && was < link.from ? link.from : link.to;
            if (!clicked && was >= link.to) end = at >= link.shownTo && was > link.to ? link.to : link.from;
            return state.tr.setSelection(TextSelection.create(state.doc, end));
          },
          props: {
            decorations: (state) =>
              DecorationSet.create(
                state.doc,
                linksIn(state.doc).flatMap((link) => {
                  const found = handlers.exists(link.target);
                  return [
                    Decoration.inline(link.from, link.shownFrom, { class: "wikilink-mark" }),
                    Decoration.inline(link.shownFrom, link.shownTo, {
                      class: found ? "wikilink" : "wikilink wikilink-new",
                      title: found
                        ? "Ctrl+click to open this note"
                        : "No note has this title yet. Ctrl+click to create it.",
                    }),
                    Decoration.inline(link.shownTo, link.to, { class: "wikilink-mark" }),
                  ];
                }),
              ),
            // The browser may report the cursor beside a link as inside its hidden end.
            handleTextInput: (view, from, to, text) => {
              if (from !== to) return false;
              const link = linksIn(view.state.doc).find((l) => from > l.from && from < l.to);
              if (!link) return false;
              const at = view.state.selection.from <= link.from ? link.from : link.to;
              view.dispatch(view.state.tr.insertText(text, at));
              return true;
            },
            handleKeyDown: (view, event) => {
              const { selection, doc, tr } = view.state;
              if (!selection.empty || (event.key !== "Backspace" && event.key !== "Delete")) return false;
              const back = event.key === "Backspace";
              const link = linksIn(doc).find((l) => (back ? l.to : l.from) === selection.from);
              if (!link) return false;
              view.dispatch(tr.delete(link.from, link.to).scrollIntoView());
              return true;
            },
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

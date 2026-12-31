import { mergeAttributes, Node } from "@tiptap/core";

import { loadImage, missingImageText } from "./images";

/** Text inside `![...]`. */
function escapeAlt(alt: string): string {
  return alt.replace(/[\\[\]]/g, "\\$&");
}

function address(src: string): string {
  return /[\s()<>]/.test(src) ? `<${src.replace(/[<>]/g, encodeURIComponent)}>` : src;
}

/**
 * An image in a line of text, written as `![alt](address "title")`. One kept
 * in Kelume is shown; any other keeps its Markdown and shows as a label,
 * because nothing is loaded from the web.
 */
export const NoteImage = Node.create({
  name: "image",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,

  addAttributes() {
    return { src: { default: "" }, alt: { default: "" }, title: { default: null } };
  },

  parseHTML() {
    // An image pasted as data: would put megabytes of text into the note.
    return [{ tag: 'img[src]:not([src^="data:"])' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes(HTMLAttributes)];
  },

  renderText({ node }) {
    return String(node.attrs.alt);
  },

  markdownTokenName: "image",
  parseMarkdown: (token, helpers) =>
    helpers.createNode("image", {
      src: String(token.href ?? ""),
      alt: token.text ?? "",
      title: token.title ? String(token.title) : null,
    }),
  renderMarkdown: (node) => {
    const { src, alt, title } = (node.attrs ?? {}) as { src: string; alt: string; title: string | null };
    const quoted = title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : "";
    return `![${escapeAlt(alt)}](${address(src)}${quoted})`;
  },

  addNodeView() {
    return ({ node }) => {
      const { src, alt } = node.attrs as { src: string; alt: string };
      const dom = document.createElement("span");
      dom.className = "note-image";
      dom.contentEditable = "false";
      loadImage(src).then(
        (url) => {
          const img = document.createElement("img");
          img.src = url;
          img.alt = alt || "Image";
          img.draggable = false;
          dom.replaceChildren(img);
        },
        () => {
          dom.classList.add("note-image-missing", "mono");
          dom.textContent = missingImageText(src, alt);
        },
      );
      return { dom };
    };
  },
});

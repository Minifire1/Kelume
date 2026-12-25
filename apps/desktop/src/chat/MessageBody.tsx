import { memo, useEffect, useState, type ReactNode } from "react";
import Markdown, { defaultUrlTransform, type Components, type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { imageId, loadImage } from "../notes/images";

/** The parts of a hast node this file reads. */
interface HastNode {
  type: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** The plain text of a node, as the code block's Copy button copies it. */
function textOf(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

/** "rust" from a code element's `language-rust` class, if it has one. */
function languageOf(pre: HastNode | undefined): string | null {
  const code = pre?.children?.find((c) => c.type === "element");
  const classes = code?.properties?.className;
  if (!Array.isArray(classes)) return null;
  const found = classes.find((c): c is string => typeof c === "string" && c.startsWith("language-"));
  return found ? found.slice("language-".length) : null;
}

/** How long "Copied" stays on the button. */
const COPIED_MS = 1500;

/** A fenced code block: its language and a Copy button on a ruled header, then the code. */
function CodeBlock({ node, children }: { node?: HastNode | undefined; children?: ReactNode }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => {
      setState("idle");
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);
  const language = languageOf(node);
  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span className="md-code-lang mono">{language ?? "text"}</span>
        <button
          type="button"
          className="md-code-copy mono"
          aria-label={language ? `Copy the ${language} code` : "Copy the code"}
          onClick={() => {
            navigator.clipboard.writeText(textOf(node).replace(/\n$/, "")).then(
              () => {
                setState("copied");
              },
              () => {
                setState("failed");
              },
            );
          }}
        >
          <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}</span>
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

/**
 * Model output rendered as Markdown. Raw HTML is never rendered. Links are
 * shown as text with their address, and images as their description: the
 * webview must not navigate away or load anything from the network.
 * GitHub-style tables and task lists are supported (remark-gfm), and fenced
 * code with a language is highlighted (rehype-highlight, common languages,
 * no guessing for blocks without one).
 */
const components: Components = {
  a: ({ children, href }) => (
    <span className="md-link">
      {children}
      {href && !(typeof children === "string" && children === href) ? <span className="md-link-href mono"> ({href})</span> : null}
    </span>
  ),
  img: ({ alt }) => <span className="md-image mono">[image{alt ? `: ${alt}` : ""}]</span>,
  // A checklist mark from the model: read-only, named for screen readers.
  input: ({ type, checked }) =>
    type === "checkbox" ? (
      <input type="checkbox" checked={checked ?? false} disabled aria-label={checked ? "Done" : "To do"} />
    ) : null,
  pre: ({ node, children }) => <CodeBlock node={node}>{children}</CodeBlock>,
  // A wide table scrolls on its own instead of widening the reply.
  table: ({ children }) => (
    <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
};

const rehypePlugins: Options["rehypePlugins"] = [[rehypeHighlight, { detect: false }]];

/** Shows the images Kelume keeps (v1.4.1); react-markdown drops addresses it does not know. */
const keepImages = (url: string) => (imageId(url) === null ? defaultUrlTransform(url) : url);

/** An image kept with a note; anything else as its description. */
function KeptImage({ src, alt }: { src?: string | undefined; alt?: string | undefined }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadImage(src ?? "").then(
      (found) => {
        if (!cancelled) setUrl(found);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [src]);
  if (url) return <img className="md-kept-image" src={url} alt={alt || "Image"} />;
  return <span className="md-image mono">[image{alt ? `: ${alt}` : ""}]</span>;
}

const noteComponents: Components = {
  ...components,
  img: ({ src, alt }) => <KeptImage src={typeof src === "string" ? src : undefined} alt={alt} />,
};

/**
 * `images` shows the pictures kept with a note, for a note's own text;
 * `pictures` gives ones already loaded, for printing, which cannot wait.
 */
export const MessageBody = memo(function MessageBody({
  text,
  images = false,
  pictures,
}: {
  text: string;
  images?: boolean;
  pictures?: ReadonlyMap<string, string> | undefined;
}) {
  const shown: Components = pictures
    ? {
        ...components,
        img: ({ src, alt }) => {
          const url = typeof src === "string" ? pictures.get(src) : undefined;
          return url ? (
            <img className="md-kept-image" src={url} alt={alt || "Image"} />
          ) : (
            <span className="md-image mono">[image{alt ? `: ${alt}` : ""}]</span>
          );
        },
      }
    : images
      ? noteComponents
      : components;
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={rehypePlugins}
        components={shown}
        urlTransform={images || pictures ? keepImages : defaultUrlTransform}
        skipHtml
      >
        {text}
      </Markdown>
    </div>
  );
});

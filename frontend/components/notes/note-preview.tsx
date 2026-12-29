"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import DOMPurify from "dompurify";
import "highlight.js/styles/github-dark.css";
import "katex/dist/katex.min.css";
import { remarkWikilinks } from "@/lib/notes/remark-wikilinks";
import { remarkReading } from "@/lib/notes/remark-reading";
import { isExternalUrl, isPdfSrc } from "@/lib/notes/assets";
import { noteMarkdownBody } from "@/lib/notes/outline";
import { resolveWikiLink } from "@/lib/notes/resolve";
import { useBlobUrl } from "@/lib/hooks";
import { useTheme, type AppliedTheme } from "@/lib/theme";
import type { NoteGraph } from "@/lib/notes/graph";

/** Map the applied theme (system choices already resolved) to a mermaid built-in theme (dark diagrams on dark UIs). */
export function mermaidThemeName(theme: AppliedTheme): "dark" | "default" {
  return theme === "dark" || theme === "high-contrast" ? "dark" : "default";
}

const PROSE_CLASS = [
  "text-text-primary",
  "[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:border-b [&_h1]:border-border [&_h1]:pb-1",
  "[&_h2]:mt-6 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:border-b [&_h2]:border-border [&_h2]:pb-1",
  "[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold",
  "[&_h4]:mt-4 [&_h4]:mb-2 [&_h4]:font-semibold",
  "[&_p]:my-3 [&_ul]:my-3 [&_ol]:my-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6",
  "[&_li]:my-1",
  "[&_a]:text-accent [&_a]:underline",
  "[&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-text-secondary [&_blockquote]:italic",
  "[&_pre]:my-3 [&_pre]:rounded-md [&_pre]:bg-bg-titlebar [&_pre]:p-3 [&_pre]:overflow-x-auto [&_pre]:text-sm",
  "[&_code]:rounded [&_code]:bg-bg-hover [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-sm [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_table]:my-3 [&_table]:border-collapse [&_th]:border [&_td]:border [&_th]:border-border [&_td]:border-border [&_th]:px-2 [&_td]:px-2 [&_th]:py-1 [&_td]:py-1",
  "[&_hr]:my-6 [&_hr]:border-border",
  "[&_img]:max-w-full [&_img]:rounded",
  "[&_.tag]:cursor-pointer [&_.tag]:rounded-full [&_.tag]:bg-bg-hover [&_.tag]:px-2 [&_.tag]:py-0.5 [&_.tag]:text-xs [&_.tag]:text-accent [&_.tag]:no-underline",
  "[&_.wikilink]:text-accent [&_.wikilink]:underline [&_.wikilink]:cursor-pointer",
  "[&_.wikilink-missing]:text-text-muted [&_.wikilink-missing]:decoration-dashed",
].join(" ");

/** Every preview but the note page's: the full width, the UI body size. */
const COMPACT_CLASS = "max-w-none leading-relaxed";

/**
 * The note page's reading styles (docs/design/ui-refresh.md § 5.3, Body):
 * the 16 px note body at a 1.7 line height in a 760 px measure, centred;
 * checklists as checkboxes without bullets — keyed to the `data-done` that
 * `remarkReading` sets from the parser's own `checked`, so tight and loose
 * items match, and a done item mutes its own content while an unfinished
 * task nested in it keeps the body colour; and
 * callouts as labelled panels, their kind in the left rule and the title's
 * words (status colours only with words, § 3.1).
 */
const READING_CLASS = [
  "mx-auto max-w-note text-note",
  "[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-1",
  "[&_li[data-done]_input[type=checkbox]]:mr-2 [&_li[data-done]_input[type=checkbox]]:size-4",
  "[&_li[data-done]_input[type=checkbox]]:align-[-0.15em] [&_li[data-done]_input[type=checkbox]]:accent-[var(--color-accent)]",
  "[&_li[data-done=true]]:text-text-muted [&_li[data-done=false]]:text-text-primary",
  "[&_.callout]:my-4 [&_.callout]:rounded-[var(--radius-panel)] [&_.callout]:border [&_.callout]:border-l-4 [&_.callout]:border-border [&_.callout]:bg-bg-secondary [&_.callout]:px-4 [&_.callout]:py-3",
  "[&_.callout>:last-child]:mb-0 [&_.callout-title]:mt-0 [&_.callout-title]:mb-1 [&_.callout-title]:font-semibold",
  "[&_.callout-note]:border-l-accent [&_.callout-important]:border-l-accent [&_.callout-tip]:border-l-success",
  "[&_.callout-warning]:border-l-warning [&_.callout-caution]:border-l-danger",
].join(" ");

export interface NotePreviewProps {
  doc: string;
  graph: NoteGraph | null;
  currentRelPath: string;
  /** Maps a Markdown asset src/href (e.g. "attachments/x.png") to a loadable
   *  URL. Defaults to identity (used by tests that don't exercise embeds). */
  resolveAssetUrl?: (src: string) => string;
  /** Explorer previews have no notes graph or note-navigation context, so they
   *  disable wikilink interactions instead of rendering every target as a
   *  dead "missing" action. */
  interactiveWikilinks?: boolean;
  /** The note page's reading styles and callouts (§ 5.3). Explorer's viewer
   *  and published pages (which follow their template) keep the compact
   *  styles. */
  reading?: boolean;
  onOpenPath: (path: string) => void;
  onCreateMissing: (target: string) => void;
  onFollowTag: (tag: string) => void;
}

/**
 * Inline PDF preview. The content endpoint sends `X-Frame-Options: DENY`, so a
 * direct <iframe src> is blocked — instead we fetch the bytes (cookie-auth,
 * same-origin) and frame a `blob:` URL, which the response's XFO doesn't cover
 * and CSP `frame-src ... blob:` permits. Falls back to a link on failure.
 */
function PdfEmbed({ url, name }: { url: string; name: string }) {
  const { blobUrl, failed } = useBlobUrl(url);

  if (failed) {
    return (
      <a href={url} target="_blank" rel="noreferrer noopener" className="text-accent underline">
        {name || "Open PDF"}
      </a>
    );
  }
  if (!blobUrl) {
    return <div className="my-2 text-sm text-text-muted">Loading PDF…</div>;
  }
  return (
    <iframe
      src={blobUrl}
      title={name || "PDF"}
      className="my-2 h-[600px] w-full rounded border border-border"
    />
  );
}

/** True when a hast child will render as a block-level PDF embed (an <iframe>/
 *  <div>). react-markdown wraps inline content in <p>, but a block element
 *  nested in <p> is invalid HTML and breaks hydration — so a paragraph holding
 *  one of these gets unwrapped (see the `p` override). */
function isPdfEmbedNode(child: unknown): boolean {
  if (!child || typeof child !== "object") return false;
  const el = child as { tagName?: string; properties?: Record<string, unknown> };
  if (el.tagName === "img") return isPdfSrc(String(el.properties?.src ?? ""));
  if (el.tagName === "a") {
    const href = String(el.properties?.href ?? "");
    return isPdfSrc(href) && !isExternalUrl(href);
  }
  return false;
}

/** Flatten a hast node's text content (mermaid source is plain text — for an
 *  unknown language rehype-highlight leaves a single text node, but walk the
 *  tree anyway so we're robust to it wrapping things in spans). */
function hastText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; value?: string; children?: unknown[] };
  if (n.type === "text" && typeof n.value === "string") return n.value;
  if (Array.isArray(n.children)) return n.children.map(hastText).join("");
  return "";
}

/**
 * Renders a ```mermaid fenced block as an inline SVG diagram. Mermaid is heavy
 * (~loads cytoscape/d3/katex) so it's dynamically imported only when a diagram
 * is actually present — keeping it off the initial /notes bundle, the same lazy
 * pattern as CodeMirror and the office viewers. `securityLevel: "strict"`
 * disables click handlers / script execution (it does NOT disable HTML labels —
 * mermaid still emits node text inside <foreignObject>, which the sanitize step
 * below deliberately preserves). We additionally sanitize the SVG with DOMPurify
 * and inject it as a DOM fragment (never as a raw-HTML string), so a malicious
 * diagram source can't smuggle script into the page. Falls back to the raw
 * source in a code block when the diagram fails to parse.
 */
function MermaidBlock({ chart }: { chart: string }) {
  const { appliedTheme: theme } = useTheme();
  const reactId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    setReady(false);
    // mermaid uses the id as a querySelector, so strip non-identifier chars
    // (React's useId returns colons that would break the selector).
    const id = `mermaid-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
    import("mermaid")
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: mermaidThemeName(theme),
        });
        const { svg } = await mermaid.render(id, chart);
        if (cancelled) return;
        const el = containerRef.current;
        if (!el) return;
        const fragment = DOMPurify.sanitize(svg, {
          // Match mermaid's own sanitizer so we preserve its <foreignObject>
          // HTML labels (mermaid defaults htmlLabels=true even under strict),
          // while still stripping <script>/handlers. A plain svg profile would
          // drop the labels and leave empty diagram nodes. mermaid already
          // DOMPurify-sanitizes its output for strict/default security; this
          // pass is defense-in-depth plus how we get a fragment to inject
          // without raw-HTML assignment.
          ADD_TAGS: ["foreignobject"],
          ADD_ATTR: ["dominant-baseline"],
          HTML_INTEGRATION_POINTS: { foreignobject: true },
          RETURN_DOM_FRAGMENT: true,
        }) as unknown as DocumentFragment;
        el.replaceChildren(fragment);
        setReady(true);
      })
      .catch(() => {
        // mermaid attaches a temp measurement node to <body> and throws before
        // its own cleanup when a diagram fails to parse/draw — remove it so a
        // broken diagram doesn't leak DOM nodes.
        for (const tmpId of [`d${id}`, id, `i${id}`]) {
          document.getElementById(tmpId)?.remove();
        }
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [chart, theme, reactId]);

  if (error) {
    return (
      <pre className="my-3 rounded-md bg-bg-titlebar p-3 text-sm">
        <code>{chart}</code>
      </pre>
    );
  }

  return (
    <div className="my-3">
      {!ready && <div className="text-sm text-text-muted">Rendering diagram…</div>}
      <div
        ref={containerRef}
        className="flex max-h-[70vh] justify-center overflow-auto [&_svg]:h-auto [&_svg]:max-w-full"
      />
    </div>
  );
}

export function NotePreview({
  doc,
  graph,
  currentRelPath,
  resolveAssetUrl,
  interactiveWikilinks = true,
  reading = false,
  onOpenPath,
  onCreateMissing,
  onFollowTag,
}: NotePreviewProps) {
  const resolve = resolveAssetUrl ?? ((s: string) => s);
  const components = useMemo<Components>(() => {
    return {
      p({ children, node, ...props }) {
        // A PDF embed renders as a block <iframe>/<div>; if this paragraph
        // holds one, drop the <p> wrapper so we never nest a block inside <p>
        // (invalid HTML → React hydration error).
        const kids = (node as { children?: unknown[] })?.children ?? [];
        if (kids.some(isPdfEmbedNode)) {
          return <>{children}</>;
        }
        return <p {...props}>{children}</p>;
      },
      pre({ children, node, ...props }) {
        // Intercept ```mermaid fenced blocks before they render as a code box.
        // react-markdown gives <pre> a single <code class="language-mermaid">
        // child; render the diagram instead and drop the <pre> chrome.
        const codeNode = (node as { children?: Array<{ tagName?: string; properties?: Record<string, unknown> }> })
          ?.children?.[0];
        const rawClass = codeNode?.properties?.className;
        const classList = Array.isArray(rawClass)
          ? rawClass.map(String)
          : String(rawClass ?? "").split(/\s+/);
        if (codeNode?.tagName === "code" && classList.includes("language-mermaid")) {
          return <MermaidBlock chart={hastText(codeNode)} />;
        }
        return <pre {...props}>{children}</pre>;
      },
      a({ className, children, href, node, ...props }) {
        const cls = String(className ?? "");
        if (cls.includes("wikilink")) {
          if (!interactiveWikilinks) return <span>{children}</span>;
          const rawProps = props as Record<string, unknown>;
          const target = String(rawProps["data-target"] ?? "");
          const res = graph
            ? resolveWikiLink(target, currentRelPath, graph.maps)
            : ({ status: "missing", target } as const);
          const missing = res.status !== "resolved";
          return (
            <a
              href="#"
              className={`wikilink ${missing ? "wikilink-missing" : ""}`}
              onClick={(e) => {
                e.preventDefault();
                if (res.status === "resolved") onOpenPath(res.path);
                else onCreateMissing(target);
              }}
            >
              {children}
            </a>
          );
        }
        // A link to a *vault* PDF embeds inline too (covers `[name](x.pdf)`,
        // incl. notes authored before PDF embedding). External PDF URLs stay
        // plain links — fetching them for a blob frame would just CORS-fail.
        const rawHref = String(href ?? "");
        if (isPdfSrc(rawHref) && !isExternalUrl(rawHref)) {
          const name = decodeURIComponent(rawHref.replace(/^<|>$/g, "")).split("/").pop() ?? "PDF";
          return <PdfEmbed url={resolve(rawHref)} name={name} />;
        }
        return (
          <a href={resolve(rawHref)} target="_blank" rel="noreferrer noopener" {...props}>
            {children}
          </a>
        );
      },
      img({ src, alt, node, ...props }) {
        const raw = String(src ?? "");
        const resolved = resolve(raw);
        // ![](file.pdf) embeds render as an inline PDF frame, not a broken img.
        if (isPdfSrc(raw)) {
          if (isExternalUrl(raw)) {
            return (
              <a href={resolved} target="_blank" rel="noreferrer noopener">
                {String(alt ?? resolved)}
              </a>
            );
          }
          return <PdfEmbed url={resolved} name={String(alt ?? "")} />;
        }
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={resolved} alt={String(alt ?? "")} loading="lazy" {...props} />
        );
      },
      span({ className, children, node, ...props }) {
        const cls = String(className ?? "");
        if (cls.includes("tag")) {
          const rawProps = props as Record<string, unknown>;
          const tag = String(rawProps["data-tag"] ?? "");
          return (
            <span
              className="tag"
              role="button"
              tabIndex={0}
              onClick={() => onFollowTag(tag)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onFollowTag(tag);
              }}
            >
              {children}
            </span>
          );
        }
        return (
          <span className={className} {...props}>
            {children}
          </span>
        );
      },
    };
  }, [graph, currentRelPath, resolve, interactiveWikilinks, onOpenPath, onCreateMissing, onFollowTag]);

  return (
    <div className={`${PROSE_CLASS} ${reading ? READING_CLASS : COMPACT_CLASS}`}>
      <ReactMarkdown
        // The reading plugin first, so a callout's title line is read before
        // wikilinks and tags split its text.
        remarkPlugins={reading ? [remarkGfm, remarkMath, remarkReading, remarkWikilinks] : [remarkGfm, remarkMath, remarkWikilinks]}
        rehypePlugins={[rehypeHighlight, rehypeKatex]}
        components={components}
        // Raw HTML stays OFF — render only via the component map.
        skipHtml
      >
        {/* Line endings normalized, so CRLF frontmatter is never shown
            either, and the Outline lists exactly these headings. */}
        {noteMarkdownBody(doc).body}
      </ReactMarkdown>
    </div>
  );
}

"use client";

import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { NotePreview } from "@/components/notes/note-preview";
import { buildGraph } from "@/lib/notes/graph";
import { isExternalUrl } from "@/lib/notes/assets";
import { splitLines, stripFrontmatter } from "@/lib/notes/parse";
import { useForcedTheme, type AppliedTheme } from "@/lib/theme";
import type { PublishPageContent, PublishTemplate } from "@/lib/api";

type State =
  | { kind: "loading" }
  | { kind: "ready"; content: PublishPageContent }
  | { kind: "unavailable" };

const SERIF_STACK = 'Georgia, "Times New Roman", Cambria, "Noto Serif", serif';

interface ThemeLayout {
  /** Reading-column width + centering. */
  article: string;
  /** Heading typography. */
  title: string;
  /** Render a top bar carrying the site title. */
  header?: boolean;
  /** Accent rule beneath the heading. */
  rule?: boolean;
  /** Render the article as a centered card floating on the page background. */
  panel?: boolean;
  /** Extra <main> classes (e.g. a muted page background). */
  page?: string;
  /** Render a Hugo Book-inspired docs shell with navigation rails. */
  bookShell?: boolean;
}

/** Layout + typography per template theme. Every knob maps to a fixed set of
 *  classes — a theme is just a key into this allow-list and can never inject
 *  arbitrary CSS/HTML, so adding a theme stays a code-only, no-migration change. */
const THEME_LAYOUT: Record<PublishTemplate["theme"], ThemeLayout> = {
  minimal: { article: "max-w-3xl", title: "mb-6 text-2xl font-semibold" },
  docs: { article: "max-w-4xl", title: "mb-6 text-2xl font-semibold", header: true },
  blog: { article: "max-w-2xl", title: "mb-8 text-center text-4xl font-bold tracking-tight" },
  // Narrow, centered reading column for long-form prose (pairs with the serif font).
  book: { article: "max-w-xl", title: "mb-8 text-center text-3xl font-semibold" },
  // Hugo Book-inspired documentation layout: left page rail, content column, right outline.
  "hugo-book": { article: "max-w-3xl", title: "mb-6 text-3xl font-semibold tracking-tight", bookShell: true },
  // Wide editorial layout with a big left title underlined by the accent.
  magazine: { article: "max-w-5xl", title: "mb-8 text-4xl font-bold tracking-tight", rule: true },
  // The note sits in a bordered card on a muted page.
  card: { article: "max-w-2xl", title: "mb-6 text-2xl font-semibold", panel: true, page: "bg-bg-secondary" },
};

/** The scheme a template fixes, or `null` for `auto` (the visitor's theme). */
function forcedThemeFor(template: PublishTemplate | null): AppliedTheme | null {
  if (template?.colorScheme === "dark") return "dark";
  if (template?.colorScheme === "light") return "light";
  return null;
}

type TocItem = { level: 2 | 3; text: string };

function cleanHeadingText(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractToc(markdown: string): TocItem[] {
  const out: TocItem[] = [];
  let inFence = false;
  for (const line of splitLines(stripFrontmatter(markdown))) {
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (!match) continue;
    const hashes = match[1] ?? "";
    const level = hashes.length === 3 ? 3 : 2;
    const text = cleanHeadingText(match[2] ?? "");
    if (text) out.push({ level, text });
  }
  return out.slice(0, 12);
}

/**
 * Public, no-auth renderer for a published note. Reuses the in-app
 * NotePreview pipeline (GFM, math, code highlight, mermaid) so the published
 * page matches the reading view exactly, and applies the publisher's
 * site-wide template (theme layout, accent, font, light/dark, footer, title).
 *
 * Wikilinks to other notes render as plain (non-navigable) text: the graph is
 * empty here, and the click handlers are no-ops — a publish token reaches one
 * note, never the rest of the vault. Local images/PDFs resolve through
 * `makeAssetUrl`, which points at the token/slug-scoped asset endpoint.
 *
 * Not-found / expired / revoked all collapse to one "unavailable" state.
 */
export function PublishedNote({
  load,
  makeAssetUrl,
}: {
  load: () => Promise<PublishPageContent>;
  /** Map a note-relative asset path to its public, token/slug-scoped URL. */
  makeAssetUrl: (relPath: string) => string;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const graph = useMemo(() => buildGraph([]), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const content = await load();
        if (!cancelled) setState({ kind: "ready", content });
      } catch {
        if (!cancelled) setState({ kind: "unavailable" });
      }
    })();
    return () => { cancelled = true; };
    // `load` is recreated per-render by the page; we only want to run once on
    // mount (the token/slug is stable for the page's lifetime).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const template = state.kind === "ready" ? state.content.template : null;

  // A template that fixes light or dark wins over the visitor's theme. The
  // page wrapper carries the scheme as `data-theme` from the first render that
  // has the template (the theme CSS is attribute-scoped), so the note never
  // paints in the visitor's scheme; `<html>` follows through the provider's
  // applied-theme setter and returns to the visitor's theme on unmount.
  const forcedScheme = forcedThemeFor(template);
  useForcedTheme(forcedScheme);

  const resolveAssetUrl = useMemo(
    () => (src: string) => {
      const clean = src.replace(/^<|>$/g, "").trim();
      if (!clean || isExternalUrl(clean)) return clean;
      let rel = clean;
      try {
        rel = decodeURIComponent(clean);
      } catch {
        /* malformed escape — use the raw value */
      }
      return makeAssetUrl(rel);
    },
    [makeAssetUrl],
  );

  if (state.kind === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-primary px-4">
        <p className="text-sm text-text-secondary">Loading…</p>
      </main>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-primary px-4">
        <div className="w-full max-w-md rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-6 shadow-sm">
          <h1 className="text-lg font-title font-medium text-text-primary">This page isn&apos;t available</h1>
          <p className="mt-2 text-sm text-text-secondary">
            The link may have expired, been unpublished, or never existed. Ask
            the person who shared it with you for a new link.
          </p>
        </div>
      </main>
    );
  }

  const tpl = state.content.template;
  const layout = THEME_LAYOUT[tpl.theme] ?? THEME_LAYOUT.minimal;
  const heading = tpl.siteTitle || state.content.title;
  const toc = layout.bookShell ? extractToc(state.content.markdown) : [];
  const style: CSSProperties = {
    ...(tpl.accent ? ({ "--color-accent": tpl.accent } as CSSProperties) : {}),
    ...(tpl.font === "serif" ? { fontFamily: SERIF_STACK } : {}),
  };
  const titleClass = `${layout.title} ${layout.rule ? "border-b-2 border-accent pb-3" : ""} text-text-primary`;
  const articleClass = `mx-auto ${layout.article} px-5 py-10 ${
    layout.panel ? "my-8 rounded-[var(--radius-panel)] border border-border bg-bg-primary px-8 shadow-sm" : ""
  }`;

  if (layout.bookShell) {
    const shellArticleClass = `${articleClass} min-w-0 lg:px-10`;
    return (
      <main className="min-h-screen bg-bg-primary" data-theme={forcedScheme ?? undefined} data-theme-scheme={tpl.colorScheme}>
        <div
          data-testid="published-hugo-book-shell"
          style={style}
          className="mx-auto grid min-h-screen max-w-7xl grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_220px]"
        >
          <aside className="hidden border-r border-border bg-bg-secondary/60 px-5 py-8 lg:block">
            <div className="sticky top-8 space-y-5">
              <div className="text-sm font-semibold text-text-primary">{tpl.siteTitle || "Filestor"}</div>
              <nav aria-label="Published pages" className="space-y-1 text-sm">
                <div className="border-l-2 border-accent pl-3 font-medium text-text-primary">
                  {state.content.title}
                </div>
              </nav>
            </div>
          </aside>
          <article data-testid="published-article" style={style} className={shellArticleClass}>
            {state.content.title && <h1 className={titleClass}>{state.content.title}</h1>}
            <NotePreview
              doc={state.content.markdown}
              graph={graph}
              currentRelPath=""
              resolveAssetUrl={resolveAssetUrl}
              onOpenPath={() => {}}
              onCreateMissing={() => {}}
              onFollowTag={() => {}}
            />
            {tpl.showFooter && (
              <footer className="mt-12 border-t border-border pt-4 text-xs text-text-muted">
                Published with Filestor.
              </footer>
            )}
          </article>
          {toc.length > 0 && (
            <aside className="hidden border-l border-border px-5 py-8 xl:block">
              <div className="sticky top-8">
                <div className="mb-3 text-xs font-semibold uppercase text-text-muted">Contents</div>
                <nav aria-label="Table of contents" className="space-y-2 text-xs text-text-secondary">
                  {toc.map((item, index) => (
                    <div key={`${item.text}-${index}`} className={item.level === 3 ? "pl-3" : ""}>
                      {item.text}
                    </div>
                  ))}
                </nav>
              </div>
            </aside>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className={`min-h-screen ${layout.page ?? "bg-bg-primary"}`} data-theme={forcedScheme ?? undefined} data-theme-scheme={tpl.colorScheme}>
      {layout.header && tpl.siteTitle && (
        <div className="border-b border-border px-5 py-3">
          <span className="text-sm font-semibold text-accent">{tpl.siteTitle}</span>
        </div>
      )}
      <article data-testid="published-article" style={style} className={articleClass}>
        {heading && !layout.header && <h1 className={titleClass}>{heading}</h1>}
        {layout.header && state.content.title && <h1 className={titleClass}>{state.content.title}</h1>}
        <NotePreview
          doc={state.content.markdown}
          graph={graph}
          currentRelPath=""
          resolveAssetUrl={resolveAssetUrl}
          onOpenPath={() => {}}
          onCreateMissing={() => {}}
          onFollowTag={() => {}}
        />
        {tpl.showFooter && (
          <footer className="mt-12 border-t border-border pt-4 text-xs text-text-muted">
            Published with Filestor.
          </footer>
        )}
      </article>
    </main>
  );
}

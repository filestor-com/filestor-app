// The cookbook pages (docs/design/docs-site-cookbook.md). Each page is one
// Markdown file in `_content/<series>/`, named and ordered by its front matter:
//
//   ---
//   order: 20
//   path: /docs/cookbook/api/create-issues-from-ci
//   navTitle: Create Issues from CI
//   title: Create board issues from a script or CI
//   description: One sentence for the page header.
//   ---
//
// A series' `index.md` is its landing page. Adding a page needs no code change.
// Read at build time on the server; the docs pages are static.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

export interface CookbookSeries {
  slug: string;
  label: string;
}

/** The series, in sidebar order. A series without pages is left out. */
export const COOKBOOK_SERIES: readonly CookbookSeries[] = [
  { slug: "app", label: "App" },
  { slug: "api", label: "API" },
  { slug: "agents", label: "Agent workflows" },
];

export interface CookbookPage {
  series: string;
  /** The file name without `.md`; `index` for the landing page. */
  slug: string;
  order: number;
  path: string;
  navTitle: string;
  title: string;
  description: string;
  markdown: string;
}

const FIELDS = ["order", "path", "navTitle", "title", "description"] as const;
const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;

export const COOKBOOK_CONTENT_DIR = path.join(process.cwd(), "app/docs/cookbook/_content");

export function parseCookbookPage(source: string, series: string, slug: string): CookbookPage {
  const match = FRONT_MATTER.exec(source);
  if (!match) throw new Error(`Cookbook page ${series}/${slug} is missing its front matter`);
  const fields = new Map<string, string>();
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0) fields.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }
  for (const field of FIELDS) {
    if (!fields.get(field)) throw new Error(`Cookbook page ${series}/${slug} front matter is missing "${field}"`);
  }
  const order = Number(fields.get("order"));
  if (!Number.isInteger(order)) throw new Error(`Cookbook page ${series}/${slug} "order" must be an integer`);
  return {
    series, slug, order,
    path: fields.get("path")!,
    navTitle: fields.get("navTitle")!,
    title: fields.get("title")!,
    description: fields.get("description")!,
    markdown: source.slice(match[0].length).replace(/^\n+/, ""),
  };
}

/** A series' pages, its landing page first, then by `order`. */
export function cookbookPages(series: string, dir = COOKBOOK_CONTENT_DIR): CookbookPage[] {
  const seriesDir = path.join(dir, series);
  if (!existsSync(seriesDir)) return [];
  return readdirSync(seriesDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => parseCookbookPage(readFileSync(path.join(seriesDir, name), "utf8"), series, name.slice(0, -3)))
    .sort((left, right) => left.order - right.order);
}

/** The series that have pages, with them. */
export function cookbook(dir = COOKBOOK_CONTENT_DIR): { series: CookbookSeries; pages: CookbookPage[] }[] {
  return COOKBOOK_SERIES.map((series) => ({ series, pages: cookbookPages(series.slug, dir) })).filter((entry) => entry.pages.length > 0);
}

export function findCookbookPage(series: string, slug: string): CookbookPage | undefined {
  return cookbookPages(series).find((page) => page.slug === slug);
}

/** The first fenced `lang` block on a recipe, without the indent of the list item it sits in, so a
 *  guide page can show a recipe's snippet without keeping a second copy (docs/design/docs-board-coding-agents.md).
 *  Throws if the block is gone, which fails the build rather than shipping an empty block. */
export function cookbookCodeBlock(series: string, slug: string, lang: string, dir = COOKBOOK_CONTENT_DIR): string {
  const page = cookbookPages(series, dir).find((candidate) => candidate.slug === slug);
  const match = page && new RegExp(`^( *)\`\`\`${lang}\\n([\\s\\S]*?)\\n\\1\`\`\`$`, "m").exec(page.markdown);
  if (!match) throw new Error(`Cookbook page ${series}/${slug} has no ${lang} block`);
  const indent = match[1];
  return match[2].split("\n").map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart())).join("\n");
}

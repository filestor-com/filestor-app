import {
  extractAssetRefs,
  extractTags,
  extractWikiLinks as extractSharedWikiLinks,
  isExternalAsset,
  maskNonText,
  parseFrontmatter,
  type WikiLink,
} from "@filestor/shared/notes";

export {
  extractAssetRefs,
  extractTags,
  isExternalAsset,
  maskNonText,
  parseFrontmatter,
};

export type NoteLink = Pick<WikiLink, "target" | "heading" | "alias">;

export function extractWikiLinks(masked: string): NoteLink[] {
  return extractSharedWikiLinks(masked).map(({ target, heading, alias }) => ({
    target,
    heading,
    alias,
  }));
}

export interface ParsedNote {
  /** frontmatter.title ?? first H1, or null (caller falls back to filename). */
  title: string | null;
  links: NoteLink[];
  tags: string[];
}

const HEADING_RE = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m;

export function parseNote(source: string): ParsedNote {
  const frontmatter = parseFrontmatter(source);
  const masked = maskNonText(source);
  const links = extractWikiLinks(masked);
  const bodyTags = extractTags(masked);
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...frontmatter.tags, ...bodyTags]) {
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  const heading = masked.match(HEADING_RE);
  const title = frontmatter.title ?? (heading ? heading[1].trim() : null);
  return { title, links, tags };
}

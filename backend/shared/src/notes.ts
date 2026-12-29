export interface WikiLink {
  raw: string;
  target: string;
  heading: string | null;
  alias: string | null;
  index: number;
}

export interface ParsedFrontmatter {
  title: string | null;
  tags: string[];
}

export const WIKILINK_PATTERN = String.raw`\[\[([^\[\]|#]+)(?:#([^\[\]|]+))?(?:\|([^\[\]]+))?\]\]`;
export const TAG_PATTERN = String.raw`(^|\s)#([A-Za-z_][\w/-]*)`;

/**
 * The note grammar's one line-break rule: CRLF, a lone CR and LF are each one
 * line break, as in CommonMark. Every pattern below that spans lines is built
 * from it, so a Windows (CRLF), classic Mac (CR) or mixed-ending note parses
 * exactly as its LF twin. Line endings are matched, never rewritten, so offsets
 * and returned text stay those of the stored bytes
 * (docs/design/notes-crlf-frontmatter.md).
 */
const EOL = String.raw`(?:\r\n|\r|\n)`;
const EOL_RE = new RegExp(EOL);

/** A note's lines under the grammar's line-break rule, for line-wise readers
 *  outside this module (e.g. a published page's table of contents). */
export function splitLines(source: string): string[] {
  return source.split(EOL_RE);
}

/**
 * An optional UTF-8 byte-order mark before the opening fence. Buffer-based
 * reads (the agent tunnel, the S3 SDK's Node stream) keep it as a leading
 * U+FEFF; it is an encoding signature, not content, so the fence after it is
 * still on the first line. It belongs to the frontmatter match: stripping
 * removes it with the block, masking blanks it like the rest.
 */
const BOM = String.raw`\uFEFF?`;

/** The leading `---` block; group 1 is its content without the fences. */
const FRONTMATTER_RE = new RegExp(String.raw`^${BOM}---[ \t]*${EOL}([\s\S]*?)${EOL}---[ \t]*(?:${EOL}|$)`);
/** The same block for masking, which leaves its closing line break in place. */
const FRONTMATTER_MASK_RE = new RegExp(String.raw`^${BOM}---[ \t]*${EOL}[\s\S]*?${EOL}---[ \t]*(?=[\r\n]|$)`);
/** A fenced code block closed by its own fence. Under `m`, JavaScript's `^`/`$`
 *  already treat CR, LF and CRLF as line terminators. */
const FENCED_CODE_RE = new RegExp(String.raw`^([ \t]*)(\`{3,}|~{3,})[^\r\n]*${EOL}[\s\S]*?${EOL}[ \t]*\2[ \t]*$`, "gm");
const INLINE_CODE_RE = /`+[^`\r\n]*`+/g;
const MD_ASSET_RE = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^()\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;

/** Blank a match to spaces but keep its line breaks, so offsets and lines hold. */
function blank(match: string): string {
  return match.replace(/[^\r\n]/g, " ");
}

export function maskNonText(source: string): string {
  let masked = source;
  masked = masked.replace(FRONTMATTER_MASK_RE, blank);
  masked = masked.replace(FENCED_CODE_RE, blank);
  masked = masked.replace(INLINE_CODE_RE, blank);
  return masked;
}

export function extractWikiLinks(masked: string): WikiLink[] {
  const out: WikiLink[] = [];
  for (const match of masked.matchAll(new RegExp(WIKILINK_PATTERN, "g"))) {
    const target = match[1].trim();
    if (!target) continue;
    out.push({
      raw: match[0],
      target,
      heading: match[2] ? match[2].trim() : null,
      alias: match[3] ? match[3].trim() : null,
      index: match.index ?? 0,
    });
  }
  return out;
}

export function extractTags(masked: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of masked.matchAll(new RegExp(TAG_PATTERN, "gm"))) {
    const tag = match[2];
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

export function parseFrontmatter(source: string): ParsedFrontmatter {
  const match = source.match(FRONTMATTER_RE);
  if (!match) return { title: null, tags: [] };

  const lines = match[1].split(EOL_RE);
  let title: string | null = null;
  const tags: string[] = [];
  const seen = new Set<string>();
  const addTag = (raw: string) => {
    const tag = raw.trim().replace(/^["']|["']$/g, "").replace(/^#/, "").trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  };

  for (let index = 0; index < lines.length; index++) {
    const titleMatch = lines[index].match(/^title[ \t]*:[ \t]*(.+?)[ \t]*$/);
    if (titleMatch && title === null) {
      title = titleMatch[1].replace(/^["']|["']$/g, "").trim() || null;
      continue;
    }
    const tagsMatch = lines[index].match(/^tags[ \t]*:[ \t]*(.*)$/);
    if (!tagsMatch) continue;
    const inline = tagsMatch[1].trim();
    if (inline) {
      inline.replace(/^\[|\]$/g, "").split(/[\s,]+/).forEach(addTag);
      continue;
    }
    for (let next = index + 1; next < lines.length; next++) {
      const item = lines[next].match(/^[ \t]*-[ \t]+(.+?)[ \t]*$/);
      if (!item) break;
      addTag(item[1]);
    }
  }
  return { title, tags };
}

/** The source without its leading frontmatter block. A pure removal: the
 *  result is the source's untouched tail, its own line endings included. */
export function stripFrontmatter(source: string): string {
  return source.replace(FRONTMATTER_RE, "");
}

export function isExternalAsset(target: string): boolean {
  return isExternalUrl(target);
}

export function extractAssetRefs(source: string): string[] {
  const masked = maskNonText(source);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of masked.matchAll(MD_ASSET_RE)) {
    const raw = match[1].trim().replace(/^<|>$/g, "").trim();
    if (!raw || isExternalAsset(raw)) continue;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // Keep malformed percent escapes verbatim; the consumer will reject an
      // invalid storage path at its normal trust boundary.
    }
    if (seen.has(decoded)) continue;
    seen.add(decoded);
    out.push(decoded);
  }
  return out;
}
import { isExternalUrl } from "./paths";

/**
 * A note's outline (docs/design/ui-refresh.md § 5.3, Side panel tabs): its
 * headings in document order, read with the same Markdown parser and
 * plugins the preview renders with, so the Outline lists exactly the
 * headings the preview shows — ATX and Setext, never a `#` line inside
 * fenced code (closed, unclosed or closed by a longer fence) or math, nor
 * the frontmatter — and names each as it reads, escapes and inline
 * Markdown resolved. Pure — no React, no data.
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { stripFrontmatter } from "./parse";
import { remarkWikilinks } from "./remark-wikilinks";

export interface OutlineHeading {
  /** 1–6. */
  level: number;
  /** The heading as it reads. */
  text: string;
  /** Offset of the heading's start in the note's text, counting each line
   *  break as one character, as the editor does. */
  offset: number;
  /** Its place among every heading the preview renders (`h1`–`h6`, empty
   *  ones included), so a jump reaches the very element. */
  index: number;
}

/**
 * A heading chosen in the Outline, for the note's view to bring into view:
 * named by its text and how many headings of the same text precede it, so
 * it is found again in the editor's live text even when that differs from
 * the saved text the Outline was read from. `seq` makes choosing the same
 * heading again a new request.
 */
export interface HeadingJump {
  path: string;
  text: string;
  occurrence: number;
  seq: number;
}

/** The index in `outline` of the heading `jump` names, or -1. */
export function findHeading(outline: OutlineHeading[], jump: Pick<HeadingJump, "text" | "occurrence">): number {
  let seen = 0;
  for (let index = 0; index < outline.length; index++) {
    if (outline[index].text !== jump.text) continue;
    if (seen === jump.occurrence) return index;
    seen++;
  }
  return -1;
}

/**
 * The Markdown the preview renders for a note: line endings normalized —
 * as the editor counts them, and so `---\r\n` frontmatter is recognized —
 * and the frontmatter removed. `offset` is where that body starts in the
 * normalized text.
 */
export function noteMarkdownBody(source: string): { body: string; offset: number } {
  const normalized = source.replace(/\r\n?/g, "\n");
  const body = stripFrontmatter(normalized);
  return { body, offset: normalized.length - body.length };
}

interface MdastNode {
  type: string;
  value?: string;
  alt?: string;
  depth?: number;
  children?: MdastNode[];
  position?: { start: { offset?: number } };
}

/** A heading's text as the preview shows it: raw HTML is skipped there
 *  (`skipHtml`), so it is here; an image, inline or by reference, reads as
 *  its alt text. */
function visibleText(node: MdastNode): string {
  if (node.type === "html") return "";
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(visibleText).join("");
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkWikilinks);

/** The note's headings, in order. Empty headings are counted (`index`) but
 *  not listed. */
export function noteOutline(source: string): OutlineHeading[] {
  const { body, offset } = noteMarkdownBody(source);
  const tree = parser.runSync(parser.parse(body)) as MdastNode;
  const headings: OutlineHeading[] = [];
  let index = 0;
  const walk = (node: MdastNode) => {
    if (node.type === "heading") {
      const text = visibleText(node).replace(/\s+/g, " ").trim();
      if (text) {
        headings.push({ level: node.depth ?? 1, text, offset: offset + (node.position?.start.offset ?? 0), index });
      }
      index++;
      return;
    }
    node.children?.forEach(walk);
  };
  walk(tree);
  return headings;
}

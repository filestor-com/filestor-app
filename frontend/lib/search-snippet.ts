/**
 * Search snippets as text segments (docs/design/ui-refresh.md Appendix A:
 * "Search snippets render as text with `<mark>` segments, never HTML").
 *
 * The search repository builds snippets with `ts_headline(…, 'StartSel=<b>,
 * StopSel=</b>')` over the raw indexed content, which it does not escape. So
 * the only markup this parser recognises is that exact marker pair; every
 * other tag, entity or quote is file content and stays literal text. Callers
 * render each segment as a React text node (a `<mark>` for a highlight) and
 * never as HTML. Pure — no React, no data access.
 */

const START = "<b>";
const STOP = "</b>";

export interface SnippetSegment {
  text: string;
  highlight: boolean;
}

export function parseSnippet(snippet: string | null | undefined): SnippetSegment[] {
  if (!snippet) return [];
  const segments: SnippetSegment[] = [];
  const push = (raw: string, highlight: boolean) => {
    const text = raw.replace(/\s+/g, " ");
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.highlight === highlight) last.text += text;
    else segments.push({ text, highlight });
  };

  let highlight = false;
  let index = 0;
  while (index < snippet.length) {
    // Outside a highlight only a start marker counts; inside, only a stop
    // marker. A stray marker of the other kind is content.
    const marker = highlight ? STOP : START;
    const at = snippet.indexOf(marker, index);
    if (at === -1) {
      push(snippet.slice(index), highlight);
      break;
    }
    push(snippet.slice(index, at), highlight);
    highlight = !highlight;
    index = at + marker.length;
  }

  // Trim the ends; a segment left empty (or only a space) goes away.
  if (segments.length > 0) segments[0].text = segments[0].text.replace(/^ /, "");
  if (segments.length > 0) {
    const last = segments[segments.length - 1];
    last.text = last.text.replace(/ $/, "");
  }
  const merged: SnippetSegment[] = [];
  for (const segment of segments) {
    if (segment.text.length === 0 || segment.text === " " && segment.highlight) continue;
    const last = merged[merged.length - 1];
    if (last && last.highlight === segment.highlight) last.text = `${last.text}${segment.text}`.replace(/ {2,}/g, " ");
    else merged.push({ ...segment });
  }
  return merged.length === 1 && merged[0].text === " " ? [] : merged;
}

/** The segments as one plain string. */
export function snippetText(segments: SnippetSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}

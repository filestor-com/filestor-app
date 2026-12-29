// Pure builders for the markdown blocks/links the Insert menu drops into the
// editor. Each returns the text plus an optional caret offset (chars from the
// insertion start) so the editor can position the cursor sensibly. No
// editor/React deps — cheap to unit-test.

export interface Snippet {
  text: string;
  /** Caret position relative to the insertion start; omitted = end of text. */
  caret?: number;
}

/** `[label](url)` — uses the selection as the label, else a "text" placeholder
 *  with the caret on it. */
export function externalLink(selection: string, url: string): Snippet {
  if (selection) return { text: `[${selection}](${url})` };
  return { text: `[text](${url})`, caret: 1 }; // caret at start of "text"
}

/** `[[]]` with the caret between the brackets (re-triggers wikilink autocomplete). */
export function internalLink(): Snippet {
  return { text: "[[]]", caret: 2 };
}

/** Fenced code block wrapping the selection; empty → caret on the content line. */
export function codeBlock(selection: string): Snippet {
  return { text: "```\n" + selection + "\n```", caret: selection ? undefined : 4 };
}

/** `$$ … $$` math block wrapping the selection; empty → caret on the content line. */
export function mathBlock(selection: string): Snippet {
  return { text: "$$\n" + selection + "\n$$", caret: selection ? undefined : 3 };
}

/** A 2-column GFM table skeleton; caret on the first header cell. */
export function table(): Snippet {
  return { text: "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n", caret: 2 };
}

/**
 * A footnote reference + its definition, using the next unused numeric label
 * in `doc` so repeated inserts don't collide on `[^1]`. The `ref` drops at the
 * caret; `definition` is appended as a block at the end of the document.
 */
export function footnote(doc: string): { ref: Snippet; definition: string } {
  const used = new Set([...doc.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1])));
  let n = 1;
  while (used.has(n)) n++;
  return { ref: { text: `[^${n}]` }, definition: `[^${n}]: ` };
}

// Pure editor helpers — no CodeMirror import, so they're safe to unit-test
// and never pull the editor bundle into SSR. The CodeMirror factory in
// editor.ts composes these.

import { TAG_PATTERN, WIKILINK_PATTERN } from "./grammar";

export interface TriggerMatch {
  /** Offset within the line where the replaceable query starts. */
  from: number;
  /** The text typed so far (used to filter completions). */
  query: string;
}

/** Detect an open "[[" wikilink immediately before the cursor. */
export function matchWikiTrigger(textBefore: string): TriggerMatch | null {
  const m = textBefore.match(/\[\[([^[\]\n]*)$/);
  if (!m) return null;
  return { from: textBefore.length - m[1].length, query: m[1] };
}

/** Detect a "#tag" token being typed immediately before the cursor. */
export function matchTagTrigger(textBefore: string): TriggerMatch | null {
  const m = textBefore.match(/(?:^|\s)#([\w/-]*)$/);
  if (!m) return null;
  return { from: textBefore.length - m[1].length, query: m[1] };
}

export interface WikiLinkHit {
  target: string;
  heading: string | null;
  alias: string | null;
}

const LINE_WIKILINK_RE = new RegExp(WIKILINK_PATTERN, "g");
const LINE_TAG_RE = new RegExp(TAG_PATTERN, "g");

/** Return the wikilink whose `[[...]]` span covers `offset` within the line. */
export function linkAtOffset(lineText: string, offset: number): WikiLinkHit | null {
  for (const m of lineText.matchAll(LINE_WIKILINK_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (offset >= start && offset <= end) {
      return {
        target: m[1].trim(),
        heading: m[2] ? m[2].trim() : null,
        alias: m[3] ? m[3].trim() : null,
      };
    }
  }
  return null;
}

/** Return the tag whose `#tag` span covers `offset` within the line. */
export function tagAtOffset(lineText: string, offset: number): string | null {
  for (const m of lineText.matchAll(LINE_TAG_RE)) {
    const start = (m.index ?? 0) + m[1].length; // skip the leading whitespace group
    const end = start + 1 + m[2].length; // "#" + tag
    if (offset >= start && offset <= end) return m[2];
  }
  return null;
}

export interface DebouncedSaver {
  /** (Re)start the timer with the latest document. */
  schedule: (doc: string) => void;
  /** Save immediately if a save is pending; no-op otherwise. */
  flush: () => void;
  /** Drop any pending save without running it. */
  cancel: () => void;
  /** Whether a save is currently scheduled. */
  isPending: () => boolean;
}

/**
 * Coalesces rapid edits into one save after `delayMs` of quiet. `flush()`
 * forces an immediate save (used on tab switch / blur / unload). Pure enough
 * to unit-test with fake timers.
 */
export function createDebouncedSaver(save: (doc: string) => void, delayMs: number): DebouncedSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: string | null = null;

  const run = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (latest !== null) {
      const doc = latest;
      latest = null;
      save(doc);
    }
  };

  return {
    schedule(doc) {
      latest = doc;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    },
    flush() {
      run();
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      latest = null;
    },
    isPending() {
      return timer !== null;
    },
  };
}

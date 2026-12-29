"use client";

import { useMemo } from "react";
import { useCachedNoteContent } from "@/lib/hooks";
import { noteOutline, type OutlineHeading } from "@/lib/notes/outline";

/**
 * The side panel's Outline (docs/design/ui-refresh.md § 5.3): the headings
 * of the note in front, from its content as the cache holds it — what the
 * editor loaded or last saved, so it follows each autosave — and never a
 * request of its own. `null` while there is no content to read: no plain
 * note in front, its content not loaded yet, or dropped because access to
 * it was lost (`useForgetLostNote`), so a lost note leaves no outline.
 */
export function useNoteOutline(path: string | null): OutlineHeading[] | null {
  const content = useCachedNoteContent(path);
  return useMemo(() => (content === undefined ? null : noteOutline(content)), [content]);
}

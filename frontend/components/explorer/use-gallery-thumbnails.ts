"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useFileActions, useRoots } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";
import {
  THUMBNAIL_MAX_CONCURRENT,
  THUMBNAIL_MAX_KEPT,
  thumbnailBlobType,
  thumbnailKey,
  thumbnailType,
} from "@/lib/thumbnails";
import type { FileEntry } from "./types";

interface Kept {
  url: string;
  /** When the card was last near the viewport (a counter, not a time). */
  usedAt: number;
}

/**
 * The Gallery's thumbnails (docs/design/ui-refresh.md § 5.2, Appendix A,
 * Thumbnails): small PNG, JPEG and WebP images (up to 5 MB; no SVG, no GIF)
 * fetched with the preview panel's inline blob read, never on an agent
 * volume, and only for cards near the viewport (`near`, the paths the view
 * reports). At most three requests run at once and at most 24 object URLs
 * are kept: to make room, the card longest out of view is evicted and its
 * URL revoked; when more than 24 eligible cards are near the viewport the
 * rest keep their icon until entries free up. Thumbnails are keyed by path
 * and modification time, so an image overwritten in place is fetched again
 * (and the old URL revoked). A folder change or unmount aborts every fetch
 * in flight and revokes every URL, and a result that still arrives for an
 * old folder is dropped before it ever becomes a URL.
 *
 * Returns the object URL for each entry path that has one.
 */
export function useGalleryThumbnails(entries: readonly FileEntry[], near: ReadonlySet<string>): ReadonlyMap<string, string> {
  const { currentPath, currentRootId } = useExplorerStore(useShallow((state) => ({
    currentPath: state.currentPath,
    currentRootId: state.currentRootId,
  })));
  const { data: roots } = useRoots();
  const fileActions = useFileActions();
  const provider = currentRootId ? roots?.find((root) => root.id === currentRootId)?.provider ?? null : null;
  // Never on an agent volume (its bytes come over the agent's tunnel), and
  // not before the volume is known.
  const enabled = provider !== null && provider !== "agent";
  const folder = `${currentRootId ?? ""}\u0000${currentPath ?? ""}`;

  const kept = useRef(new Map<string, Kept>());
  const inFlight = useRef(new Map<string, AbortController>());
  const failed = useRef(new Set<string>());
  const clock = useRef(0);
  /** Bumped when a fetch settles, so the queue moves on. */
  const [version, setVersion] = useState(0);
  /** The kept object URLs by thumbnail key, as rendered. */
  const [shown, setShown] = useState<ReadonlyMap<string, string>>(() => new Map());

  // A folder change, losing eligibility and unmount: abort and revoke all.
  useEffect(() => {
    const keptNow = kept.current;
    const inFlightNow = inFlight.current;
    const failedNow = failed.current;
    return () => {
      for (const controller of inFlightNow.values()) controller.abort();
      inFlightNow.clear();
      for (const entry of keptNow.values()) URL.revokeObjectURL(entry.url);
      keptNow.clear();
      failedNow.clear();
      setShown(new Map());
    };
  }, [folder, enabled]);

  /** The eligible cards near the viewport, in display order, at most 24. */
  const wanted = useMemo(() => {
    const result: Array<{ key: string; path: string; type: string }> = [];
    if (!enabled) return result;
    for (const entry of entries) {
      if (result.length >= THUMBNAIL_MAX_KEPT) break;
      if (!near.has(entry.path)) continue;
      const type = thumbnailType(entry);
      if (type) result.push({ key: thumbnailKey(entry), path: entry.path, type });
    }
    return result;
  }, [entries, near, enabled]);

  const listedKeys = useMemo(() => new Set(entries.map((entry) => thumbnailKey(entry))), [entries]);

  useEffect(() => {
    if (!enabled) return;
    let changed = false;
    const publish = () => setShown(new Map([...kept.current].map(([key, entry]) => [key, entry.url])));
    const wantedKeys = new Set(wanted.map((item) => item.key));

    // An image no longer listed as it was — overwritten (a new modification
    // time), renamed or deleted — goes at once.
    for (const [key, entry] of kept.current) {
      if (listedKeys.has(key)) continue;
      URL.revokeObjectURL(entry.url);
      kept.current.delete(key);
      changed = true;
    }
    for (const [key, controller] of inFlight.current) {
      if (wantedKeys.has(key)) continue;
      // Scrolled away (or gone) before it arrived: not worth the slot.
      controller.abort();
      inFlight.current.delete(key);
    }
    clock.current += 1;
    for (const item of wanted) {
      const entry = kept.current.get(item.key);
      if (entry) entry.usedAt = clock.current;
    }

    for (const item of wanted) {
      if (kept.current.has(item.key) || inFlight.current.has(item.key) || failed.current.has(item.key)) continue;
      if (inFlight.current.size >= THUMBNAIL_MAX_CONCURRENT) break;
      if (kept.current.size + inFlight.current.size >= THUMBNAIL_MAX_KEPT) {
        // Make room by the card longest out of view; if every kept one is
        // in view, this card (and the rest) keep their icon for now.
        let oldest: string | null = null;
        let oldestAt = Infinity;
        for (const [key, entry] of kept.current) {
          if (wantedKeys.has(key) || entry.usedAt >= oldestAt) continue;
          oldest = key;
          oldestAt = entry.usedAt;
        }
        if (oldest === null) break;
        URL.revokeObjectURL(kept.current.get(oldest)!.url);
        kept.current.delete(oldest);
        changed = true;
      }
      const controller = new AbortController();
      const keptMap = kept.current;
      const inFlightMap = inFlight.current;
      const failedSet = failed.current;
      inFlightMap.set(item.key, controller);
      fileActions.content(item.path, { inline: true, signal: controller.signal })
        .then((response) => response.blob())
        .then((blob) => {
          // Aborted (folder change, unmount, scrolled away): never stored.
          if (controller.signal.aborted) return;
          const type = thumbnailBlobType(blob.type, item.type);
          if (!type) {
            failedSet.add(item.key);
            return;
          }
          const image = blob.type === type ? blob : new Blob([blob], { type });
          keptMap.set(item.key, { url: URL.createObjectURL(image), usedAt: clock.current });
          publish();
        })
        .catch(() => {
          if (!controller.signal.aborted) failedSet.add(item.key);
        })
        .finally(() => {
          if (inFlightMap.get(item.key) === controller) inFlightMap.delete(item.key);
          if (!controller.signal.aborted) setVersion((value) => value + 1);
        });
    }
    if (changed) publish();
  }, [wanted, listedKeys, enabled, fileActions, version]);

  return useMemo(() => {
    const urls = new Map<string, string>();
    if (!enabled) return urls;
    for (const entry of entries) {
      const url = shown.get(thumbnailKey(entry));
      if (url) urls.set(entry.path, url);
    }
    return urls;
  }, [entries, enabled, shown]);
}

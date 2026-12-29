"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** How far outside the folder's visible area a card counts as near. */
const NEAR_MARGIN = "200px 0px";

/**
 * Which cards are near the viewport, for the Gallery's thumbnails
 * (Appendix A, Thumbnails): one IntersectionObserver over the folder's
 * scrolling region (`data-folder-scroll`), with a margin so a card is
 * ready just before it scrolls in. Each card registers its element by path.
 * Without IntersectionObserver nothing is near, and cards keep their icon.
 */
export function useNearViewport(container: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const observer = useRef<IntersectionObserver | null>(null);
  const elements = useRef(new Map<string, Element>());
  const keys = useRef(new WeakMap<Element, string>());
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const root = container.current?.closest<HTMLElement>("[data-folder-scroll]") ?? null;
    const io = new IntersectionObserver((records) => {
      setNear((previous) => {
        let next: Set<string> | null = null;
        for (const record of records) {
          const key = keys.current.get(record.target);
          if (key === undefined) continue;
          const isNear = record.isIntersecting;
          if (isNear === (next ?? previous).has(key)) continue;
          next ??= new Set(previous);
          if (isNear) next.add(key);
          else next.delete(key);
        }
        return next ?? previous;
      });
    }, { root, rootMargin: NEAR_MARGIN });
    observer.current = io;
    for (const element of elements.current.values()) io.observe(element);
    return () => {
      io.disconnect();
      observer.current = null;
    };
  }, [container]);

  const track = useCallback((key: string, element: Element | null) => {
    const previous = elements.current.get(key);
    if (previous === element) return;
    if (previous) {
      observer.current?.unobserve(previous);
      elements.current.delete(key);
      // A queued notification from a removed card must not revive its path.
      keys.current.delete(previous);
    }
    if (element) {
      elements.current.set(key, element);
      keys.current.set(element, key);
      observer.current?.observe(element);
      return;
    }
    setNear((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  return { near, track };
}

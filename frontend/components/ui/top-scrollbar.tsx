"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cx } from "./styles";

/**
 * A horizontal scrollbar drawn above a sideways-scrolling row, kept in step
 * with it (docs/design/fix-30-board-top-scrollbar.md). It is drawn, not the
 * browser's own, so it looks the same and stays visible on every platform
 * (overlay scrollbars hide until you scroll). Drag the thumb, or click the
 * track to move there. The row hides its own scrollbar and still scrolls by
 * trackpad, Shift+wheel and keyboard; this bar shows only while the row is
 * wider than its box. It is a pointer affordance only, so it stays out of the
 * accessibility tree and the tab order.
 */
export function TopScrollbar({ target, className }: { target: RefObject<HTMLElement | null>; className?: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const [size, setSize] = useState({ scroll: 0, client: 0 });
  const [left, setLeft] = useState(0);

  // Remeasure after every render and watch the row and each child: a column
  // can change width (fonts, cards loading) without the row's box resizing.
  // A passive effect, so the row's ref is attached even when the row comes
  // after this bar in the tree.
  useEffect(() => {
    const row = target.current;
    if (!row) return;
    const measure = () => {
      setSize((prev) => prev.scroll === row.scrollWidth && prev.client === row.clientWidth ? prev : { scroll: row.scrollWidth, client: row.clientWidth });
      setLeft(row.scrollLeft);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const child of Array.from(row.children)) observer.observe(child);
    return () => observer.disconnect();
  });

  // However the row scrolled (this bar, trackpad, keyboard, a focused card), the thumb follows.
  useEffect(() => {
    const row = target.current;
    if (!row) return;
    const follow = () => setLeft(row.scrollLeft);
    row.addEventListener("scroll", follow, { passive: true });
    return () => row.removeEventListener("scroll", follow);
  }, [target]);

  if (size.scroll <= size.client) return null;

  const scrollTo = (value: number) => {
    const row = target.current;
    if (row) row.scrollLeft = Math.max(0, Math.min(value, size.scroll - size.client));
  };
  /** Row pixels per track pixel. */
  const ratio = () => size.scroll / (trackRef.current?.clientWidth || size.client);
  const onThumbDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, left: target.current?.scrollLeft ?? 0 };
  };
  const onThumbMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) scrollTo(drag.current.left + (event.clientX - drag.current.x) * ratio());
  };
  const onThumbUp = () => { drag.current = null; };
  // A click on the track centres the view on that point of the row.
  const onTrackDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = event.currentTarget.getBoundingClientRect();
    scrollTo((event.clientX - track.left) * ratio() - size.client / 2);
  };

  return (
    <div
      ref={trackRef}
      aria-hidden="true"
      data-top-scrollbar=""
      onPointerDown={onTrackDown}
      className={cx("relative h-2 w-full cursor-pointer touch-none rounded-full bg-bg-secondary", className)}
    >
      <div
        data-top-scrollbar-thumb=""
        onPointerDown={onThumbDown}
        onPointerMove={onThumbMove}
        onPointerUp={onThumbUp}
        onPointerCancel={onThumbUp}
        style={{ width: `${(size.client / size.scroll) * 100}%`, left: `${(left / size.scroll) * 100}%` }}
        className="absolute inset-y-0 rounded-full bg-border-strong transition-colors hover:bg-text-muted"
      />
    </div>
  );
}

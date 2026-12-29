"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { cx } from "./styles";

const RESIZE_STEP = 16;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A vertical splitter (`separator` with a value) between two panels: drag it
 * with a pointer, or focus it and use ArrowLeft / ArrowRight. `side` is the
 * side of the separator the resized panel sits on.
 */
export function PanelResizer({
  label,
  value,
  min,
  max,
  side,
  onChange,
  className = "",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  side: "left" | "right";
  onChange: (width: number) => void;
  className?: string;
}) {
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const signedDelta = side === "left" ? delta : -delta;
      onChange(clamp(value + signedDelta, min, max));
    };
    const onEnd = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={startResize}
      onKeyDown={(event) => {
        const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (direction === 0) return;
        const signedDirection = side === "left" ? direction : -direction;
        onChange(clamp(value + signedDirection * RESIZE_STEP, min, max));
        event.preventDefault();
      }}
      className={cx("group relative z-10 w-1.5 shrink-0 cursor-col-resize focus:outline-none", className)}
    >
      <div className="mx-auto h-full w-px bg-transparent group-hover:bg-accent group-focus:bg-accent" />
    </div>
  );
}

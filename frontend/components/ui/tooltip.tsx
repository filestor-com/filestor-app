"use client";

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { cx } from "./styles";

const GAP = 6;
const MARGIN = 8;
const HIDE_DELAY = 100;

/** Whether an open `<dialog>` that does not contain `node` sits above it. */
function isUnderModal(node: Element | null): boolean {
  if (!node) return false;
  return Array.from(document.querySelectorAll("dialog[open]")).some((dialog) => !dialog.contains(node));
}

export interface TooltipProps {
  /**
   * Supplementary text. Never the only carrier of essential information:
   * the trigger's accessible name and visible content must stand alone.
   */
  content: ReactNode;
  /** One focusable element, e.g. a `Button` or `IconButton`. */
  children: ReactElement<{ "aria-describedby"?: string; "aria-label"?: string }>;
  side?: "top" | "bottom";
  /** Hover delay before showing; keyboard focus shows at once. */
  openDelay?: number;
  /**
   * Whether the tooltip becomes the trigger's accessible description
   * (`aria-describedby`). Defaults to true, except when `content` is the
   * same string as the trigger's `aria-label` (it would be read twice).
   * Pass false when the trigger already exposes the content another way.
   */
  describe?: boolean;
  className?: string;
}

/**
 * Hover and keyboard-focus tooltip (WAI-ARIA tooltip pattern, WCAG 1.4.13):
 * shown on pointer hover after `openDelay` and on keyboard focus, hoverable,
 * dismissed with Escape without moving focus, and hidden on blur, focus
 * elsewhere, activation (click, Enter, Space), pointer leave, scroll and
 * resize, and when a modal dialog opens above it. It stays hidden while its
 * trigger's popup is open (`aria-expanded="true"`, e.g. a `Menu` button), so
 * it never covers that popup. It is positioned `fixed` so overflow
 * containers do not clip it.
 */
export function Tooltip({
  content,
  children,
  side = "bottom",
  openDelay = 400,
  describe,
  className,
}: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointerFocus = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
    }
  }, []);

  const schedule = useCallback(
    (next: boolean, delay: number) => {
      clearTimer();
      // A trigger whose popup is open (a menu button with
      // aria-expanded="true") shows no tooltip: it would cover the popup.
      const apply = () => setOpen(next && !wrapperRef.current?.querySelector('[aria-expanded="true"]'));
      if (delay <= 0) {
        apply();
        return;
      }
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        apply();
      }, delay);
    },
    [clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  // While visible, its trigger becoming expanded (a menu opening by any
  // path, with or without a click or a focus change) hides it at once.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!open || !wrapper || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      if (wrapper.querySelector('[aria-expanded="true"]')) schedule(false, 0);
    });
    observer.observe(wrapper, { attributes: true, attributeFilter: ["aria-expanded"], subtree: true });
    return () => observer.disconnect();
  }, [open, schedule]);

  // While visible, Escape anywhere dismisses it (WCAG 1.4.13, without moving
  // focus) and is consumed: the capture-phase listener runs before an
  // enclosing dialog, React handlers or Explorer's window-level
  // clear-selection, so one keystroke closes only the tooltip. With no
  // tooltip visible nothing is registered and Escape works as usual.
  // A tooltip under a modal dialog that does not contain its trigger is not
  // visible to the user, so it closes without taking that dialog's Escape.
  // Focus moving outside the trigger (into a dialog, say) also closes it,
  // and scrolling or resizing would leave it detached from its trigger.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!isUnderModal(wrapperRef.current)) {
        event.preventDefault();
        event.stopPropagation();
      }
      schedule(false, 0);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node | null)) schedule(false, 0);
    };
    const dismiss = () => schedule(false, 0);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, schedule]);

  useLayoutEffect(() => {
    const trigger = wrapperRef.current;
    const tip = tipRef.current;
    if (!open || !trigger || !tip) return;
    const anchor = trigger.getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    const below = anchor.bottom + GAP;
    const above = anchor.top - box.height - GAP;
    let top = side === "top" ? above : below;
    if (side === "bottom" && below + box.height > window.innerHeight - MARGIN && above >= MARGIN) top = above;
    if (side === "top" && above < MARGIN) top = below;
    const centered = anchor.left + anchor.width / 2 - box.width / 2;
    const left = Math.max(MARGIN, Math.min(centered, window.innerWidth - box.width - MARGIN));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  }, [open, side]);

  const triggerLabel = isValidElement(children) ? children.props["aria-label"] : undefined;
  const describes = describe ?? !(typeof content === "string" && content === triggerLabel);
  const trigger = describes
    ? cloneElement(children, {
        "aria-describedby": cx(children.props["aria-describedby"], id),
      })
    : children;

  return (
    <span
      ref={wrapperRef}
      className="inline-flex"
      onPointerEnter={(event: PointerEvent) => {
        if (event.pointerType !== "touch") schedule(true, openDelay);
      }}
      onPointerLeave={(event: PointerEvent) => {
        // A mouse press dragged off the trigger never clicks; drop the
        // sentinel so a later keyboard focus still opens the tooltip. Touch
        // pointers leave on lift, before the tap's focus, so keep it there.
        if (event.pointerType === "mouse") pointerFocus.current = false;
        schedule(false, HIDE_DELAY);
      }}
      onPointerCancel={() => {
        pointerFocus.current = false;
      }}
      onPointerDown={() => {
        // A click focuses the trigger; that focus should not reopen it.
        pointerFocus.current = true;
        schedule(false, 0);
      }}
      onFocus={() => {
        if (pointerFocus.current) {
          pointerFocus.current = false;
          return;
        }
        schedule(true, 0);
      }}
      onBlur={() => {
        pointerFocus.current = false;
        schedule(false, 0);
      }}
      // Activating the trigger, by pointer or by Enter/Space, dismisses it:
      // the action may open something the tooltip would cover.
      onClick={() => {
        // By click, any focus the press caused has happened. Where a press
        // does not focus the button (Safari), clear the sentinel here so the
        // next keyboard focus is not mistaken for a pointer focus.
        pointerFocus.current = false;
        schedule(false, 0);
      }}
    >
      {trigger}
      <span
        ref={tipRef}
        id={id}
        role="tooltip"
        aria-hidden={describes ? undefined : true}
        hidden={!open}
        onPointerEnter={clearTimer}
        className={cx(
          "fixed z-[1100] max-w-xs rounded-[var(--radius-button)] bg-text-primary px-2 py-1 text-meta font-medium text-bg-primary shadow-md",
          className,
        )}
      >
        {content}
      </span>
    </span>
  );
}

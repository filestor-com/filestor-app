"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Optional extra classes on the `<dialog>` (e.g. wider `max-w-*`). */
  className?: string;
  /** When true, Escape / backdrop close are ignored (e.g. in-flight attach). */
  closeDisabled?: boolean;
  /** Id of the element that describes the dialog (`aria-describedby`). */
  describedBy?: string;
  /** Element focused once the dialog opens; otherwise the browser's default. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /**
   * Return focus to the element that had it when the dialog opened, once it
   * closes or unmounts — unless focus has since moved somewhere else on
   * purpose (outside the dialog, and not to `<body>`).
   */
  restoreFocus?: boolean;
  /**
   * Keep keystrokes inside the dialog: none reaches page-level shortcut
   * handlers (Explorer's Escape clear-selection, Delete, Enter …), and
   * Escape closes only this dialog. A keystroke something inside already
   * consumed (`preventDefault`, e.g. a tooltip's Escape) is left alone.
   */
  containKeys?: boolean;
  /**
   * Runs once the dialog has closed and focus was returned — where focus
   * should go when the invoker no longer exists (e.g. a closed context menu).
   */
  onAfterClose?: () => void;
}

/** Give focus back to `invokerRef`'s element, once, if nothing else took it. */
function returnFocus(dialog: HTMLDialogElement, invokerRef: { current: HTMLElement | null }, enabled: boolean) {
  const invoker = invokerRef.current;
  invokerRef.current = null;
  if (!enabled || !invoker?.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body && !dialog.contains(active)) return;
  invoker.focus();
}

/**
 * The app's modal: a native `<dialog>` opened with `showModal()` (focus
 * trapped, page inert, Escape cancels), named by its title. Below 768 px it
 * keeps a 16 px gutter so nothing touches or overflows the viewport edges.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  closeDisabled = false,
  describedBy,
  initialFocusRef,
  restoreFocus = false,
  containKeys = false,
  onAfterClose,
}: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeDisabledRef = useRef(closeDisabled);
  closeDisabledRef.current = closeDisabled;
  const restoreFocusRef = useRef(restoreFocus);
  restoreFocusRef.current = restoreFocus;
  const initialFocus = useRef(initialFocusRef);
  initialFocus.current = initialFocusRef;
  const afterClose = useRef(onAfterClose);
  afterClose.current = onAfterClose;
  /** Whether this dialog was shown, so `onAfterClose` follows real closes only. */
  const shownRef = useRef(false);
  /** Who had focus when the dialog opened, to give it back on close. */
  const invokerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (el.open) return;
      const active = document.activeElement;
      invokerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      el.showModal();
      shownRef.current = true;
      initialFocus.current?.current?.focus();
    } else {
      if (el.open) el.close();
      // Also after the browser closed it itself (native Escape).
      returnFocus(el, invokerRef, restoreFocusRef.current);
      if (shownRef.current) {
        shownRef.current = false;
        afterClose.current?.();
      }
    }
  }, [open]);

  // Unmounted while open (its owner went away): still hand focus back. Only
  // once the node has really left the document — Strict Mode's simulated
  // unmount keeps it open, and the page behind it inert.
  useEffect(() => {
    const el = dialogRef.current;
    return () => {
      if (el && !el.isConnected) returnFocus(el, invokerRef, restoreFocusRef.current);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (!containKeys) return;
    event.stopPropagation();
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // Handle Escape here rather than through the native cancel event, so it
    // behaves the same everywhere and is never delivered twice.
    event.preventDefault();
    if (!closeDisabledRef.current) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        // React passes a nested dialog's cancel/close up the component tree
        // (they don't bubble in the DOM): only this dialog's own count.
        if (e.target !== e.currentTarget) return;
        if (closeDisabledRef.current) e.preventDefault();
      }}
      onClose={(e) => {
        // A dialog opened from inside this one (a confirmation) closing must
        // not close this one too.
        if (e.target !== e.currentTarget) return;
        if (closeDisabledRef.current) {
          // Browser may still fire close after a raced cancel — keep modal up
          // only while the node is still mounted. Unmount-while-busy (e.g.
          // Attach success) can fire close on a detached <dialog>; showModal()
          // then throws InvalidStateError.
          const el = dialogRef.current;
          if (el?.isConnected && open && !el.open) {
            try {
              el.showModal();
            } catch {
              /* detached / already tearing down */
            }
          }
          return;
        }
        onClose();
      }}
      className={`m-auto w-full max-w-md rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-0 text-text-primary shadow-lg backdrop:bg-black/40 max-md:max-w-[calc(100vw-2rem)] ${className ?? ""}`}
    >
      <div className="border-b border-border-subtle px-5 py-3">
        <h2 id={titleId} className="text-sm font-semibold">{title}</h2>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

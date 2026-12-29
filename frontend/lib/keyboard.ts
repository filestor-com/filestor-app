/**
 * Keyboard helpers for the workspace shortcuts (docs/design/ui-refresh.md
 * § 4.4). Pure — no React, no data access.
 */

/** macOS and iOS use Cmd as the primary modifier; everything else, Ctrl. */
export function isApplePlatform(nav: Pick<Navigator, "platform" | "userAgent"> | undefined =
  typeof navigator === "undefined" ? undefined : navigator): boolean {
  if (!nav) return false;
  return /Mac|iPhone|iPad|iPod/i.test(nav.platform || nav.userAgent || "");
}

interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Mod+<key>: Cmd on Apple platforms, Ctrl elsewhere, and no other modifier.
 *  On macOS Ctrl+K stays the text fields' "delete to end of line". */
export function isModKey(event: KeyLike, key: string, apple = isApplePlatform()): boolean {
  if (event.altKey || event.shiftKey) return false;
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.key.toLowerCase() === key.toLowerCase();
}

/** The `aria-keyshortcuts` value for Mod+<key>. */
export function modKeyShortcut(key: string, apple = isApplePlatform()): string {
  return `${apple ? "Meta" : "Control"}+${key.toUpperCase()}`;
}

/** Whether a key press lands where it types text: a text field, a select or
 *  an editor (CodeMirror is contenteditable). Single-key shortcuts such as
 *  `/` must not fire there. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("[contenteditable]:not([contenteditable='false'])")) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "reset", "submit", "color", "file", "image"].includes(target.type);
  }
  return false;
}

/** Marks the workspace shell's own chrome (the sidebar, the drawer and the
 *  narrow-screen top bar) so page-level shortcuts can tell it apart from the
 *  page (docs/design/ui-refresh.md § 4.4). */
export const SHELL_CHROME_ATTRIBUTE = "data-shell-chrome";

/** Whether a key press comes from the shell's chrome rather than the page:
 *  Explorer's shortcuts (Escape, Delete, F2, Mod+A/C/X/V) never fire from
 *  the sidebar (§ 4.4). */
export function isInShellChrome(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${SHELL_CHROME_ATTRIBUTE}]`) !== null;
}

/** Shift+F10 or the ContextMenu key: open the focused item's context menu
 *  (docs/design/ui-refresh.md § 6). */
export function isContextMenuKey(event: KeyLike): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

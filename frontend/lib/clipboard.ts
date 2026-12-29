/**
 * Copy text to the clipboard from inside a modal `<dialog>`, reporting
 * whether it actually worked.
 *
 * Two things make this different from `lib/notes/clipboard`'s
 * `copyTextToClipboard` (which is the right helper for menus and inline
 * buttons, and stays sync so it runs inside the click gesture):
 *
 *  - The `execCommand` fallback textarea is mounted inside the open
 *    `<dialog>`. A node appended to `document.body` is inert behind a
 *    `showModal()` dialog, so its selection is empty and the copy command
 *    copies nothing.
 *  - It returns success/failure. Callers that render a "Copied" confirmation
 *    for a one-time secret (share tokens are shown once) must not claim the
 *    copy happened when it didn't — the user would close the dialog with an
 *    empty clipboard and no way to recover the token.
 */
export interface ClipboardOptions {
  isCurrent: () => boolean;
  fallbackHost: HTMLElement;
}
export async function copyToClipboard(text: string, options?: ClipboardOptions): Promise<boolean> {
  const host = options?.fallbackHost;
  const current = () => {
    try { return !options || (options.isCurrent() && !!host?.isConnected && (!(host instanceof HTMLDialogElement) || host.open)); }
    catch { return false; }
  };
  if (!current()) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      if (!current()) return false;
      await navigator.clipboard.writeText(text);
      return current();
    }
  } catch {
    if (!current()) return false;
  }
  if (!current()) return false;
  const ta = document.createElement("textarea");
  try {
    if (!current()) return false;
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    const fallbackHost = host ?? document.querySelector("dialog[open]") ?? document.body;
    if (!current()) return false;
    fallbackHost.appendChild(ta);
    if (!current()) return false;
    ta.focus();
    if (!current()) return false;
    ta.select();
    if (!current()) return false;
    ta.setSelectionRange(0, text.length);
    if (!current()) return false;
    const copied = document.execCommand("copy");
    return current() && copied;
  } catch { return false; }
  finally { ta.value = ""; ta.remove(); }
}

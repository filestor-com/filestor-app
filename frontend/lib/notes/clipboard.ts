// Robust "copy this text" that works without the async Clipboard API.
//
// navigator.clipboard is unavailable in insecure contexts (e.g. opening the
// app over a LAN IP instead of localhost) and can be permission-gated, which
// silently broke the notes context-menu copy actions. A hidden-textarea +
// document.execCommand("copy") works synchronously within the click gesture,
// in insecure contexts, and without a permission prompt — so we use it as the
// primary path and only fall back to the async API.
export function copyTextToClipboard(text: string): boolean {
  if (typeof document !== "undefined" && typeof document.execCommand === "function") {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    const selection = document.getSelection();
    const prevRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    // Restore any prior page selection the textarea hijacked.
    if (prevRange && selection) {
      selection.removeAllRanges();
      selection.addRange(prevRange);
    }
    if (ok) return true;
  }
  // Last resort: the async API (no-op if missing / rejected).
  void (typeof navigator !== "undefined" ? navigator.clipboard?.writeText(text).catch(() => {}) : undefined);
  return false;
}

/** A delete's effect on the folder, for the focus once its dialog closes:
 *  the folder's order when it was confirmed, and what it actually removed. */
export interface Removal {
  order: readonly string[];
  removed: readonly string[];
}

/**
 * Focus after entries leave the folder (docs/design/ui-refresh.md § 5.2):
 * when a delete removed them and focus was lost with them (the selection
 * bar or the dialog's invoker went), or was handed back to a removed
 * entry's row that the listing still shows, it moves to the entry that
 * follows the removed ones in the folder's order before the delete, else
 * the one before, else the folder's scrolling region. Focus the user put
 * somewhere else is left alone, and nothing moves when nothing was removed.
 *
 * Rows carry `data-entry-path`, and each row's keyboard stop (its name)
 * `data-entry-name`; the region is `data-folder-scroll`.
 */
export function focusAfterRemoval({ removed, order }: Removal): void {
  if (removed.length === 0) return;
  const gone = new Set(removed);
  const active = document.activeElement;
  const activeRow = active?.closest<HTMLElement>("[data-entry-path]");
  // Focus left in a dialog that has closed (its confirm button), or on a
  // removed entry's row still listed until the refetch lands, is lost too.
  const lost = !active || active === document.body || !active.isConnected
    || active.closest("dialog")?.open === false
    || (activeRow !== null && activeRow !== undefined && gone.has(activeRow.dataset.entryPath ?? ""));
  if (!lost) return;
  const indices = order.map((path, index) => (gone.has(path) ? index : -1)).filter((index) => index >= 0);
  const last = indices.length > 0 ? Math.max(...indices) : -1;
  const first = indices.length > 0 ? Math.min(...indices) : order.length;
  const next = order.slice(last + 1).find((path) => !gone.has(path))
    ?? order.slice(0, first).reverse().find((path) => !gone.has(path));
  const region = document.querySelector<HTMLElement>("[data-folder-scroll]");
  const row = next
    ? Array.from(region?.querySelectorAll<HTMLElement>("[data-entry-path]") ?? []).find((element) => element.dataset.entryPath === next)
    : undefined;
  const target = row?.querySelector<HTMLElement>("[data-entry-name]") ?? region;
  target?.focus();
}

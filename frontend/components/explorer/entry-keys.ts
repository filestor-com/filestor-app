import type { KeyboardEvent } from "react";

/** Enter on an entry's name opens it (a folder, the viewer); Space, a
 *  click or the checkbox selects it. Modified Enters are left alone. */
export function openOnEnter(event: KeyboardEvent<HTMLElement>, open: () => void) {
  if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  event.stopPropagation();
  open();
}

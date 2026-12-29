import type { ClipboardEvent } from "react";

export const IMAGES_NOT_ENABLED = "Image attachments are not enabled.";

/** Board text is text and links only (docs/design/board-native-ui.md):
 *  a pasted image is refused rather than embedded or uploaded elsewhere.
 *  Returns true when the paste was an image and was stopped. */
export function refusePastedImages(event: ClipboardEvent<HTMLTextAreaElement | HTMLInputElement>): boolean {
  const items = Array.from(event.clipboardData?.items ?? []);
  if (!items.some((item) => item.kind === "file" && item.type.startsWith("image/"))) return false;
  event.preventDefault();
  return true;
}

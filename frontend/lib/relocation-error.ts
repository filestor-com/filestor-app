import { ApiError } from "./api-error";

export function folderRecovery(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== null) return null;
  if (error.status === 412) return "The source folder changed. Compare both folders before retrying.";
  if (error.status === 502) return "Could not confirm completion. Compare both locations before retrying.";
  return null;
}

/** A folder copy can encounter a late collision after writing some children. */
export function relocationConflict(error: unknown, action: "rename" | "move"): string | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== null) return null;
  const next = action === "rename" ? "Choose a different name." : "Choose a different folder or rename the item.";
  return `A file or folder already exists at the destination. ${next} For folders, check both locations for partially copied items.`;
}

/**
 * The note page header's pure rules (docs/design/ui-refresh.md § 5.3):
 * the breadcrumb above a note and the save state beside it. No React, no
 * data.
 */
import type { StorageRoot } from "@/lib/api";
import { relativeToRoot } from "@filestor/shared/paths";
import { notesHref } from "./location";

/** Explicitly open the vault directory, even if a note is remembered. */
export function vaultCrumb(vault: Pick<StorageRoot, "id" | "name">) {
  return { name: vault.name, href: notesHref(vault.id, { folder: "" }) };
}

/** Match the Notes tree's relative folder segments, excluding the note. */
export function noteCrumbs(vault: Pick<StorageRoot, "id" | "name" | "path">, notePath: string) {
  const relative = relativeToRoot(vault.path, notePath);
  if (!relative) return [];
  const folders = relative.split("/").filter(Boolean).slice(0, -1);
  return [
    vaultCrumb(vault),
    ...folders.map((name, index) => ({
      name,
      href: notesHref(vault.id, { folder: folders.slice(0, index + 1).join("/") }),
    })),
  ];
}

export type NoteSaveState = "idle" | "saving" | "saved" | "error";

export interface NoteSaveStatusInput {
  /** Whether this note may be written now (role, and access not lost). */
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
  /** Whether the note holds edits not yet saved. */
  isDirty: boolean;
  saveState: NoteSaveState;
  saveError: string | null;
}

export interface NoteSaveStatus {
  /** The words shown (and announced); empty when there is nothing to say. */
  label: string;
  tone: "muted" | "danger";
}

/**
 * Saved / Saving… / Read-only / the error. A note that cannot be written
 * says "Read-only" only once the role is known, so nothing is claimed about
 * the user's access while it resolves; unsaved edits it can no longer save
 * (a downgrade, or access lost while open) say so whatever the role.
 */
export function noteSaveStatus({ canEdit, roleResolved, isDirty, saveState, saveError }: NoteSaveStatusInput): NoteSaveStatus {
  if (!canEdit) {
    if (isDirty) return { label: "Read-only — unsaved changes", tone: "danger" };
    return { label: roleResolved ? "Read-only" : "", tone: "muted" };
  }
  switch (saveState) {
    case "saving":
      return { label: "Saving…", tone: "muted" };
    case "saved":
      return { label: "Saved", tone: "muted" };
    case "error":
      return { label: `Not saved: ${saveError ?? "Save failed"}`, tone: "danger" };
    default:
      return { label: "", tone: "muted" };
  }
}

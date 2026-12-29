"use client";

import { useId, useState } from "react";
import { BOARD_TITLE_MAX } from "@filestor/shared/boards";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { cx, fieldClasses, labelClasses } from "@/components/ui/styles";
import { CommandOutcome } from "./command-outcome";
import { IMAGES_NOT_ENABLED, refusePastedImages } from "./paste-images";
import type { TextFieldModel } from "./use-board-editor";
import type { BoardAssetsModel } from "./use-board-assets";
import { ImageUploadControls, pastedImages } from "./image-upload-controls";

/** A text conflict: the current text beside the draft, and the two ways
 *  out (docs/design/board-native-ui.md § Commands). */
export function TextConflict({ subject, current, onKeepMine, onUseCurrent }: {
  subject: string;
  current: string;
  onKeepMine: () => void;
  onUseCurrent: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-[var(--radius-panel)] border border-border-strong p-3">
      <p className="text-control font-medium text-text-primary">Someone else changed the {subject} while you were editing.</p>
      <p className="text-meta text-text-muted">Current version:</p>
      <p className="max-h-48 overflow-auto whitespace-pre-wrap rounded-[var(--radius-input)] bg-bg-secondary p-2 text-control text-text-secondary [overflow-wrap:anywhere]">{current || "(empty)"}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={onKeepMine}>Keep editing my draft</Button>
        <Button size="sm" onClick={() => setConfirming(true)}>Use current version</Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Discard your draft?"
        message={`Your draft of the ${subject} will be replaced by the current version.`}
        confirmLabel="Discard my draft"
        danger
        onConfirm={() => { setConfirming(false); onUseCurrent(); }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}

/**
 * Title or description: shown as text, edited as a draft with explicit
 * Save and Cancel. The draft survives a failure, an unconfirmed save and a
 * conflict.
 */
export function IssueTextField({ label, field, value, canEdit, multiline, display, uploads }: {
  label: string;
  /** Image uploads into this text (the description), when enabled. */
  uploads?: BoardAssetsModel;
  field: TextFieldModel;
  value: string;
  canEdit: boolean;
  multiline: boolean;
  display: React.ReactNode;
}) {
  const id = useId();
  const [pasteRefused, setPasteRefused] = useState(false);
  const inFlight = field.status === "saving" || field.status === "checking";
  // Cancel waits for a definite answer, unknown included (Check again).
  const unresolved = inFlight || field.status === "unknown";
  if (!field.editing) {
    return (
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">{display}</div>
        {canEdit && <Button size="sm" variant="ghost" aria-label={`Edit ${label.toLowerCase()}`} onClick={field.edit}>Edit</Button>}
      </div>
    );
  }
  const common = {
    id,
    value: field.draft,
    disabled: field.status === "saving" || field.status === "checking" || field.status === "unknown",
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => { setPasteRefused(false); field.setDraft(event.target.value); },
    onPaste: (event: React.ClipboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      if (!uploads?.enabled) { setPasteRefused(refusePastedImages(event)); return; }
      const files = pastedImages(event);
      if (files.length > 0) uploads.add(files);
    },
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Escape" && !unresolved) { event.preventDefault(); field.cancel(); } },
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); field.save(); }}>
      <label htmlFor={id} className={labelClasses}>{label}</label>
      {multiline
        ? <textarea {...common} rows={8} autoFocus className={cx(fieldClasses, "block w-full py-2")} />
        : <input {...common} maxLength={BOARD_TITLE_MAX} autoFocus className={cx(fieldClasses, "h-9 w-full")} />}
      {pasteRefused && <p role="status" className="text-meta text-text-muted">{IMAGES_NOT_ENABLED}</p>}
      {uploads && multiline && <ImageUploadControls assets={uploads} disabled={unresolved} />}
      {field.conflict && (
        <TextConflict subject={label.toLowerCase()} current={field.conflict.value} onKeepMine={field.keepMine} onUseCurrent={field.useCurrent} />
      )}
      <CommandOutcome status={field.status} subject={label.toLowerCase()} onCheckAgain={field.checkAgain} />
      {field.error && <ErrorBanner>{field.error}</ErrorBanner>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={inFlight || field.status === "unknown" || field.conflict !== null || field.draft === value || uploads?.busy === true}>
          {field.status === "saving" ? "Saving…" : "Save"}
        </Button>
        <Button size="sm" onClick={field.cancel} disabled={unresolved}>Cancel</Button>
      </div>
    </form>
  );
}

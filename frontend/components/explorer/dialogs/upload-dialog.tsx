"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { identityEpoch } from "@/lib/identity-epoch";
import { UploadFailures } from "../upload-failures";
import { useUploadDialog } from "./use-upload-dialog";

interface UploadDialogProps {
  open: boolean;
  onClose: () => void;
  targetDir: string;
}

export function UploadDialog({ open, onClose, targetDir }: UploadDialogProps) {
  return open ? <UploadPicker key={`${identityEpoch()}:${targetDir}`} onClose={onClose} targetDir={targetDir} /> : null;
}

function UploadPicker({ onClose, targetDir }: Omit<UploadDialogProps, "open">) {
  const { select, submit, cancel, stopping, progress, completed, failures, limit, canSubmit } = useUploadDialog(targetDir, onClose);
  const pending = progress !== null;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (failures.length && input.current) input.current.value = "";
  }, [failures]);
  return (
    <Dialog open onClose={onClose} title="Upload Files" closeDisabled={pending} containKeys restoreFocus>
      <div className="space-y-3">
        <p className="text-sm text-text-secondary">
          Files with existing names will be skipped. Replacing a file can erase its original contents.
        </p>
        {limit !== null && <p className="text-sm text-text-secondary">Up to {limit.toLocaleString()} bytes per file. Other limits may apply.</p>}
        <input
          ref={input}
          type="file"
          multiple
          aria-label="Choose files"
          disabled={pending}
          onChange={(event) => select(Array.from(event.currentTarget.files ?? []))}
          className="w-full text-sm text-text-primary"
        />
        {progress && (
          <p role="status" className="text-sm text-text-primary [overflow-wrap:anywhere]">
            {stopping ? "Stopping" : "Uploading"} {progress.number} of {progress.total}{" "}
            <bdi>{progress.name}</bdi> · {progress.queued} queued
          </p>
        )}
        {completed.length > 0 && (
          <details className="text-sm text-text-secondary">
            <summary>Uploaded ({completed.length})</summary>
            <ul className="mt-1 max-h-24 overflow-y-auto [overflow-wrap:anywhere]">
              {completed.map((name, index) => <li key={index}><bdi>{name}</bdi></li>)}
            </ul>
          </details>
        )}
        {failures.length > 0 && (
          <ErrorBanner>
            Check these uploads
            <UploadFailures failures={failures} />
            <p className="mt-2">After an interruption, refresh and compare the saved files. Select only missing files to retry. Uploads do not resume automatically.</p>
          </ErrorBanner>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={pending ? cancel : onClose} disabled={stopping}>
            {pending ? "Cancel upload" : "Cancel"}
          </Button>
          <Button variant="primary" size="sm" onClick={submit} disabled={!canSubmit}>
            {pending ? "Uploading…" : "Upload"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

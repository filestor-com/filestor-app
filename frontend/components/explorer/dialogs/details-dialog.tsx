"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { FileEntry } from "@/lib/api";
import { useFileActions } from "@/lib/hooks";
import { formatSize } from "@/lib/format";

export function DetailsDialog({
  open,
  onClose,
  filePath,
}: {
  open: boolean;
  onClose: () => void;
  filePath: string;
}) {
  const fileActions = useFileActions();
  const [info, setInfo] = useState<FileEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setInfo(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setInfo(null);
    setError(null);
    fileActions
      .info(filePath)
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [open, filePath]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const heading = info?.name ?? filePath.split("/").pop() ?? "Details";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-md flex-col rounded-[var(--radius-panel)] border border-border bg-bg-secondary shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Title bar — matches the file viewer dialog. */}
        <div className="flex items-center justify-between rounded-t-[var(--radius-panel)] bg-slate-900 px-4 py-2.5 text-slate-100">
          <div className="flex min-w-0 items-center gap-3">
            <span className="rounded bg-slate-700/60 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-200">
              Details
            </span>
            <span className="truncate text-sm font-medium text-white" title={heading}>
              {heading}
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded-[var(--radius-button)] p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
            title="Close"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5">
          {error && <p className="text-sm text-danger">{error}</p>}
          {!error && !info && <p className="text-sm text-text-muted">Loading…</p>}
          {info && (
            <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-sm">
              <Row label="Name" value={info.name} />
              <Row label="Type" value={prettyType(info)} />
              {info.type === "file" && <Row label="Size" value={formatSize(info.size)} />}
              <Row label="Modified" value={new Date(info.modifiedAt).toLocaleString()} />
              {info.mimeType && <Row label="MIME type" value={info.mimeType} mono />}
              <Row label="Permissions" value={info.permissions} mono />
              <Row label="Path" value={info.path} mono wrap />
            </dl>
          )}
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              aria-label="Close details"
              onClick={onClose}
              className="rounded-[var(--radius-button)] px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  wrap,
}: {
  label: string;
  value: string;
  mono?: boolean;
  wrap?: boolean;
}) {
  return (
    <>
      <dt className="text-text-muted">{label}</dt>
      <dd
        className={[
          "text-text-primary",
          mono ? "font-mono text-xs" : "",
          wrap ? "break-all" : "truncate",
        ].join(" ")}
        title={value}
      >
        {value}
      </dd>
    </>
  );
}

function prettyType(info: FileEntry): string {
  if (info.type === "directory") return "Folder";
  if (info.type === "symlink") return "Symbolic link";
  return "File";
}

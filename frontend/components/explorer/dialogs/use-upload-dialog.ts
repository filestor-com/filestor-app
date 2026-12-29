"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AGENT_UPLOAD_MAX_BYTES } from "@filestor/shared/contracts";
import { useAuthActions, useUploadFile, type TransferFailure } from "@/lib/hooks";
import { identityTicket } from "@/lib/identity-epoch";
import { interruptedUpload, uploadFailure } from "@/lib/upload-failure";

function useUploadLimit(targetDir: string) {
  const auth = useAuthActions();
  const { data } = useQuery({
    queryKey: ["upload-limit"],
    queryFn: async () => (await auth.config()).maxUploadBytes,
    retry: false,
  });
  const server = typeof data === "number" && Number.isSafeInteger(data) && data > 0 ? data : null;
  if (!targetDir.startsWith("agent://")) return server;
  return Math.min(server ?? AGENT_UPLOAD_MAX_BYTES, AGENT_UPLOAD_MAX_BYTES);
}

/** One opening, destination and identity. Abort only this batch on
 *  cancellation or unmount. Storage may have committed a sent request. */
export function useUploadDialog(targetDir: string, onClose: () => void) {
  const upload = useUploadFile();
  const limit = useUploadLimit(targetDir);
  const [owner] = useState(identityTicket);
  const [files, setFiles] = useState<File[]>([]);
  const [failures, setFailures] = useState<TransferFailure[]>([]);
  const [completed, setCompleted] = useState<string[]>([]);
  const [current, setCurrent] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const running = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, []);

  function select(next: File[]) {
    setFiles(next);
    setFailures([]);
    setCompleted([]);
  }

  function cancel() {
    if (!running.current) return;
    setStopping(true);
    running.current.abort();
  }

  async function submit() {
    if (running.current || !files.length || !owner.current()) return;
    const batch = new AbortController();
    running.current = batch;
    const failed: TransferFailure[] = [];
    for (const [index, file] of files.entries()) {
      if (running.current !== batch || !owner.current()) return;
      if (limit !== null && file.size > limit) {
        failed.push({ path: file.name, error: `File too large. Choose a file of ${limit.toLocaleString()} bytes or less.` });
        continue;
      }
      setCurrent(index);
      let interrupted = false;
      try {
        await upload.mutateAsync({ targetDir, file, signal: batch.signal });
        if (running.current !== batch || !owner.current()) return;
        setCompleted((names) => [...names, file.name]);
      } catch (reason) {
        failed.push(uploadFailure(file, reason));
        interrupted = interruptedUpload(reason);
      }
      // A reply can win the race with Cancel. Preserve the acknowledgement
      // but still honor the user's decision to stop the rest of the batch.
      if (interrupted || batch.signal.aborted) {
        for (const remaining of files.slice(index + 1)) {
          failed.push({ path: remaining.name, error: "Not started. The upload was interrupted." });
        }
        break;
      }
    }
    if (running.current !== batch || !owner.current()) return;
    running.current = null;
    setCurrent(null);
    setStopping(false);
    setFiles([]);
    setFailures(failed);
    if (!failed.length) onClose();
  }

  const progress = current === null ? null : {
    name: files[current].name, number: current + 1, total: files.length, queued: files.length - current - 1,
  };
  return { select, submit, cancel, stopping, progress, completed, failures, limit, canSubmit: !progress && files.length > 0 };
}

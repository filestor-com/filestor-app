"use client";

import { useCallback } from "react";
import { useTransferEntries } from "@/lib/hooks";
import { useExplorerStore } from "@/lib/store";
import { identityEpoch, isCurrentIdentityEpoch } from "@/lib/identity-epoch";

/** Shared paste controller for keyboard and context-menu entry points. */
export function useClipboardTransfer() {
  const isPending = useExplorerStore((state) => state.clipboardTransferPending);
  const transfer = useTransferEntries();

  const pasteInto = useCallback(async (targetDir: string) => {
    const {
      clipboard,
      beginClipboardTransfer,
      clearClipboard,
      endClipboardTransfer,
      setClipboard,
      setTransferFailures,
    } = useExplorerStore.getState();
    const operation = clipboard.operation;
    const paths = [...clipboard.paths];
    if (!operation || paths.length === 0) return;
    if (!beginClipboardTransfer()) return;
    const epoch = identityEpoch();

    try {
      const result = await transfer.mutateAsync({ operation, paths, targetDir });
      // Another user or workspace signed in meanwhile: the shell has reset
      // the Explorer store, and this identity's clipboard and failures must
      // not come back into it (Appendix A, Identity).
      if (!isCurrentIdentityEpoch(epoch)) return;
      setTransferFailures(result.failures, "clipboard");
      const currentClipboard = useExplorerStore.getState().clipboard;
      const clipboardIsUnchanged = currentClipboard.operation === operation
        && currentClipboard.paths.length === paths.length
        && currentClipboard.paths.every((path, index) => path === paths[index]);
      // Copy/cut remains usable while a paste is running. Do not erase a new
      // clipboard selection when the older transfer eventually completes.
      if (clipboardIsUnchanged) {
        if (result.failures.length === 0) clearClipboard();
        else setClipboard(operation, result.failures.map((failure) => failure.path));
      }
    } finally {
      if (isCurrentIdentityEpoch(epoch)) endClipboardTransfer();
    }
  }, [transfer]);

  return { pasteInto, isPending };
}

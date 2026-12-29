"use client";
import { useEffect, useRef } from "react";
import type { ApiTokenMetadataDto } from "@filestor/shared/api-tokens";
import type { ApiTokenRowViewModel } from "./use-api-token-row";
export function ApiTokenRowActions({ row, model, restoreFocus }: { row: ApiTokenMetadataDto; model: ApiTokenRowViewModel; restoreFocus: () => void }) {
  const panel = useRef<HTMLDialogElement>(null), closeButton = useRef<HTMLButtonElement>(null), opener = useRef<HTMLElement | null>(null), wasOpen = useRef(false), restore = useRef(restoreFocus);
  restore.current = restoreFocus;
  useEffect(() => () => { if (wasOpen.current) restore.current(); }, []);
  useEffect(() => {
    if (model.mode === "rename" || model.mode === "revoke" || model.mode === "pending") {
      if (panel.current && !panel.current.open) {
        // The invoking button is disabled by the time this effect runs, which
        // moves focus to the body; prefer the control captured at the click.
        opener.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
        panel.current.showModal(); wasOpen.current = true;
        // Start a destructive confirmation on its least destructive control.
        if (model.mode === "revoke") closeButton.current?.focus();
      }
    } else {
      panel.current?.close();
      if (wasOpen.current) { wasOpen.current = false; const target = opener.current; opener.current = null; if (target?.isConnected && !(target instanceof HTMLButtonElement && target.disabled)) target.focus(); else restore.current(); }
    }
  }, [model.mode]);
  const openAction = (mode: "rename" | "revoke", event: { currentTarget: HTMLElement }) => { opener.current = event.currentTarget; model.open(mode); };
  return <div className="mt-3 grid gap-2 text-sm">
    <div className="flex gap-4"><button type="button" disabled={model.mode !== "idle"} onClick={event => openAction("rename", event)}>Rename token</button><button type="button" disabled={!model.canRevoke || model.mode !== "idle"} onClick={event => openAction("revoke", event)}>Revoke token</button></div>
    <p role="status">{model.message}</p>{model.mode.endsWith("Unknown") && <button type="button" onClick={model.refresh}>Refresh token metadata</button>}
    <dialog ref={panel} aria-label="Token lifecycle action" onCancel={event => { event.preventDefault(); model.close(); }} className="w-[min(32rem,95vw)] rounded-lg border border-border bg-bg-primary p-6 text-text-primary backdrop:bg-black/50">
      {(model.mode === "rename" || model.mode === "revoke" || model.mode === "pending") && <>
      <h4 className="font-semibold break-words">{row.name}</h4><p className="break-all">Public ID: {row.id}</p>
      {model.mode === "rename" && <form className="mt-4 grid gap-3" onSubmit={event => { event.preventDefault(); void model.submit("rename"); }}><label>New token name<input autoFocus value={model.name} onChange={event => model.changeName(event.target.value)} aria-invalid={!!model.error} aria-describedby={`rename-${row.id}-error`} className="block w-full border border-border p-2" /></label><p id={`rename-${row.id}-error`}>{model.error}</p><button disabled={!!model.error} type="submit">Save token name</button></form>}
      {model.mode === "revoke" && <div className="mt-4 grid gap-3"><p>Stops new requests using this token after revocation completes. Work already authorized and separate links may continue.</p><button type="button" onClick={() => void model.submit("revoke")}>Confirm revocation</button></div>}
      {model.mode === "pending" && <p role="status">Waiting for confirmation…</p>}
      <button ref={closeButton} type="button" disabled={model.mode === "pending"} onClick={model.close} className="mt-4">Close</button>
      </>}
    </dialog>
  </div>;
}

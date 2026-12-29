"use client";
import type { ApiTokenIssuanceViewModel } from "./use-api-token-issuance";
export function ApiTokenSecretDialog({ model }: { model: ApiTokenIssuanceViewModel }) {
  return <dialog ref={model.dialog} onCancel={event => { event.preventDefault(); model.dismissSecret(); }} onClose={model.onDialogClose} aria-labelledby="api-token-secret-title" className="w-[min(36rem,95vw)] rounded-xl border border-border bg-bg-primary p-6 text-text-primary backdrop:bg-black/50">
    <h2 id="api-token-secret-title" className="font-semibold">Token created</h2><p className="my-3">Copy this token now. You won't be able to see it again. Closing this dialog loses the secret.</p>
    <label className="block">Your API token<input ref={model.bindSecretInput} readOnly autoComplete="off" spellCheck={false} className="my-2 w-full border border-border p-2 font-mono text-sm" /></label>
    <p role="status">{model.copied}</p><div className="mt-4 flex gap-4"><button type="button" onClick={() => void model.copy()}>Copy token</button><button type="button" onClick={model.dismissSecret}>Done</button></div>
  </dialog>;
}

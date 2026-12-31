import { API_TOKEN_LIMITS } from "@filestor/shared/api-tokens";
import { API_TOKEN_SCOPE_PRESENTATIONS, tokenTimestamp } from "@/lib/api-token-ui";
import type { ApiTokensViewModel } from "./use-api-tokens";
import { ApiTokenScopeFields } from "./api-token-scope-fields";
import { ApiTokenPresets } from "./api-token-presets";

const inputClass = "w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm";
export function ApiTokenDraft({ model, onClose }: { model: ApiTokensViewModel; onClose: () => void }) {
  const draft = model.draft;
  if (!draft) return null;
  const errors = model.validation?.errors ?? {};
  return <form className="grid gap-4 border-t border-border-subtle px-6 py-5" onSubmit={event => { event.preventDefault(); model.reviewDraft(); }} aria-label="API token draft">
    <div><h3 className="font-semibold">New token preview</h3><p className="text-sm text-text-secondary">Review the workspace, permissions and expiry before starting fresh verification. Creating the token requires a separate confirmation.</p></div>
    <label className="grid gap-1 text-sm">Workspace
      <select value={draft.value.organizationId} onChange={event => model.update({ organizationId: event.target.value })} className={inputClass} aria-describedby="token-workspace-error">
        <option value="">Choose a workspace</option>{model.organizations.map(org => <option key={org.id} value={org.id}>{org.name} ({org.id})</option>)}
      </select>
    </label>
    <p id="token-workspace-error" className="text-sm text-text-secondary">{errors.organizationId ?? (draft.value.organizationId ? `Workspace ID: ${draft.value.organizationId}` : "Workspace selection is required.")}</p>
    {model.rolePending && <p role="status" className="text-sm">Loading your role in this workspace…</p>}
    {model.roleError && <div className="text-sm" role="status">Couldn't verify your role in this workspace. <button type="button" className="underline" onClick={model.retryRole}>Retry role lookup</button></div>}
    <label className="grid gap-1 text-sm">Token name<input value={draft.value.name} onChange={event => model.update({ name: event.target.value })} className={inputClass} aria-describedby="token-name-error" autoComplete="off" /></label>
    <p id="token-name-error" className="text-sm text-text-secondary">{errors.name ?? `Up to ${API_TOKEN_LIMITS.maximumNameCharacters} Unicode characters. Duplicate names are allowed; tokens are identified by their public IDs.`}</p>
    <ApiTokenPresets presets={model.presets} onChoose={model.applyPreset} />
    <ApiTokenScopeFields teamRequired={model.teamRequired} options={model.scopes} selected={draft.value.scopes} onChange={model.toggleScope}
      availableBoundaries={model.widerBoundaries} enabledBoundaries={draft.boundaries} onBoundaryChange={model.toggleBoundary} />
    {draft.value.scopes.length === 0 && <p role="status" className="text-sm text-amber-700">No operation scopes selected. This token would not authorize any scoped operation.</p>}
    {model.disallowed && <p role="status" className="text-sm">Some selected permissions aren't available for your current workspace role. Review them before continuing.</p>}
    {model.unmetPartners.map(({ scope, partner }) => <p key={scope} role="status" className="text-sm text-amber-700">
      “{API_TOKEN_SCOPE_PRESENTATIONS[scope].label}” works only together with “{API_TOKEN_SCOPE_PRESENTATIONS[partner].label}”, which you have not selected.</p>)}
    <fieldset className="grid gap-2 text-sm"><legend className="font-medium">Expiry</legend>
      <label className="flex gap-2"><input type="radio" name="token-expiry" checked={!draft.customExpiry} onChange={() => model.setCustomExpiry(false)} />{API_TOKEN_LIMITS.defaultLifetimeMs / 86400000} days from starting verification</label>
      <label className="flex gap-2"><input type="radio" name="token-expiry" checked={draft.customExpiry} onChange={() => model.setCustomExpiry(true)} />Custom expiry</label>
      {draft.customExpiry && <label className="grid gap-1">Expiry in your local timezone<input type="datetime-local" value={draft.localExpiry} onChange={event => model.setCustomExpiry(true, event.target.value)} className={inputClass} aria-describedby="token-expiry-error" /></label>}
      <p id="token-expiry-error" className="text-text-secondary">{errors.expiresAt ?? `Custom expiry must leave at least ${API_TOKEN_LIMITS.minimumIntentLifetimeMs / 60000} minutes for admission, with a maximum of ${API_TOKEN_LIMITS.maximumLifetimeMs / 86400000} days. The server fixes the final absolute expiry when verification starts.`}</p>
    </fieldset>
    <div className="flex flex-wrap gap-2"><button type="submit" disabled={!model.canPreview} className="rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm text-text-on-accent disabled:opacity-50">Review selection</button>
      <button type="button" onClick={onClose} className="rounded-[var(--radius-button)] border border-border px-4 py-2 text-sm">Close preview</button></div>
    <p role="status">{model.admissionStatus.message}</p>
    {model.admissionStatus.unknown && <button type="button" onClick={model.checkAdmission}>Check pending token request</button>}
    {model.preview && <section aria-label="Token selection preview" className="grid gap-2 rounded-[var(--radius-input)] border border-border p-4 text-sm">
      <h4 className="font-semibold">Review this selection</h4><p>Name: {model.preview.name}</p><p className="break-words">Workspace: {model.workspaceName(model.preview.organizationId)} ({model.preview.organizationId})</p>
      <ul className="list-disc pl-5">{model.preview.scopes.map(scope => <li key={scope}>{API_TOKEN_SCOPE_PRESENTATIONS[scope].label} ({scope}){API_TOKEN_SCOPE_PRESENTATIONS[scope].boundary === "account" && " — your account across workspaces"}</li>)}</ul>
      {model.previewIncludesAccount && <p role="note" className="text-amber-700">This selection includes account-wide permissions. They act as you outside the selected workspace and stay tied to this workspace membership.</p>}
      <p>Expiry: {model.preview.expiresAt ? <time dateTime={model.preview.expiresAt} title={model.preview.expiresAt}>{tokenTimestamp(model.preview.expiresAt)}</time> : `${API_TOKEN_LIMITS.defaultLifetimeMs / 86400000} days from starting verification; no expiry has been fixed yet`}</p>
      <p>Only these selected permissions would be requested. Current membership, permissions, account state and billing still apply.</p>
      <button type="button" disabled={model.admissionStatus.busy || model.admissionStatus.unknown} onClick={() => void model.startVerification()} className="w-fit rounded-[var(--radius-button)] border border-border px-4 py-2 disabled:opacity-50">Continue to verification</button>
    </section>}
  </form>;
}

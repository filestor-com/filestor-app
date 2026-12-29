"use client";
import { useState } from "react";
import { apiTokenActionApprovalPath } from "@filestor/shared/api-tokens";
import { approvalLiteral } from "@/lib/action-approval-display";
import { tokenTimestamp } from "@/lib/api-token-ui";
import { API_TOKENS_SETTINGS_PATH } from "@/lib/settings-sections";
import { useActionApproval } from "./use-action-approval";
import { ActionApprovalSummaryView } from "./action-approval-summary";
import { ApiTokenReauthForm } from "./api-token-reauth-form";
const states = {
  pending: "Waiting for fresh verification and your deliberate approval.",
  approving: "Verification is in progress. The action is not approved yet.",
  approved: "Approved for one matching redemption. Approval does not execute the action.",
  redeemed: "The proof was spent. This does not establish whether the action succeeded. Check the affected resource independently.",
  denied: "This request was denied.", canceled: "The requesting client canceled this request.", expired: "This request expired.", invalid: "The request or its impact changed and this approval is invalid.",
};
export function ActionApproval({ id }: { id: string }) {
  const model = useActionApproval(id), { flow } = model, request = flow.request;
  const path = apiTokenActionApprovalPath(id);
  return <main className="mx-auto grid max-w-3xl gap-5 p-6">
    <h1 className="text-2xl font-title font-medium">Review token action</h1>
    <p className="font-semibold">Deny unless you just ran this action. A link alone does not establish that you requested it.</p>
    <p>Starting verification here replaces any token-creation or other action verification in this browser session.</p>
    <p id="token-review-message" role="status">{flow.message || (model.busy ? "Checking request…" : "Review the complete request before continuing.")}</p>
    {!model.userId && path && <a href={`/login?returnTo=${encodeURIComponent(path)}`} className="underline">Sign in as the token owner</a>}
    {model.viewer && <p>Signed in as <bdi>{approvalLiteral(model.viewer)}</bdi> ({model.userId}). Approval requires the same user who owns this token.</p>}
    {request && <>
      <section aria-label="Request identity" className="grid gap-2 border border-border p-4">
        <p>Operation: <bdi>{request.operationId}</bdi></p>
        <p>Request public ID: <bdi>{request.id}</bdi></p>
        <p>Workspace: <bdi>{approvalLiteral(request.organization.name ?? "Name unavailable")}</bdi> (<bdi>{request.organization.id}</bdi>)</p>
        <p>Requesting token: <bdi>{approvalLiteral(request.token.name)}</bdi> (<bdi>{request.token.id}</bdi>)</p>
        <p>Token created: <time dateTime={request.token.createdAt}>{tokenTimestamp(request.token.createdAt)}</time></p>
        <p>Requested: <time dateTime={request.createdAt}>{tokenTimestamp(request.createdAt)}</time></p>
        <p>Current deadline: <time dateTime={request.expiresAt}>{tokenTimestamp(request.expiresAt)}</time></p>
        <p>State: {request.state}. {states[request.state]}</p>
      </section>
      {request.selfDestructive && <p>This action ends the requesting token when it succeeds. A later missing request or rejected token does not prove success; use an independent observer.</p>}
      {model.summary ? <ActionApprovalSummaryView summary={model.summary} /> : <p>This display cannot be safely interpreted. Approval is unavailable; you can still deny this request.</p>}
      {model.canReview && <button type="button" disabled={model.busy} onClick={model.accept}>Continue with this request</button>}
      {model.canStart && <button type="button" onClick={() => void model.start()}>Start fresh verification</button>}
      {flow.progress?.phase === "verified" && <button type="button" disabled={!model.canApprove} onClick={() => void model.approve()} className="rounded bg-accent p-3 text-text-on-accent disabled:opacity-50">Approve this action once</button>}
      <ApprovalDenial key={`${id}:${request.operationId}`} platform={model.platform} disabled={!model.canDeny} deny={model.deny} />
    </>}
    <ApiTokenReauthForm key={`${id}:${flow.progress?.phase}:${flow.phase}`} model={model.reauth} purpose="action" />
    {flow.progress?.phase === "oauth" && <p>Google verification is unfinished. Read status after returning.</p>}
    <button type="button" disabled={model.busy} onClick={() => void model.refresh()}>Read request status</button>
    <p>Deny and revoke requires a working sign-in. Other recovery paths are token self-revocation or owned-token revocation with an authorized token, the password-reset “Revoke all API tokens” choice, or membership removal by a workspace manager.</p>
    <a href={API_TOKENS_SETTINGS_PATH} className="underline">Return to account and token management</a>
  </main>;
}

function ApprovalDenial({ platform, disabled, deny }: { platform: boolean; disabled: boolean; deny: (revoke: boolean) => Promise<void> }) {
  const [revoke, setRevoke] = useState(platform);
  return <section className="grid gap-2" aria-label="Deny request">
    {platform && <p>If you did not just run this platform action, treat this token as compromised.</p>}
    <label><input type="checkbox" checked={revoke} disabled={disabled} onChange={event => setRevoke(event.target.checked)} /> Also revoke this token</label>
    <button type="button" disabled={disabled} onClick={() => void deny(revoke)} className={platform ? "rounded border-2 border-red-500 p-2 font-semibold" : "underline"}>{revoke ? "Deny and revoke this token" : "Deny"}</button>
  </section>;
}

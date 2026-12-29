"use client";
import { apiTokenActionApprovalPath } from "@filestor/shared/api-tokens";
import { approvalLiteral } from "@/lib/action-approval-display";
import { tokenTimestamp } from "@/lib/api-token-ui";
import type { ActionApprovalsModel } from "./use-action-approvals";
/** The page owns the ViewModel, so it also knows when this list has loaded. */
export function ActionApprovalsCard({ model }: { model: ActionApprovalsModel }) {
  return <section aria-label="Token action requests" className="grid gap-3 rounded border border-border p-6">
    <h2 className="font-semibold">Token action requests</h2>
    <p>Open requests across your tokens and issuing workspaces. Deny requests you did not initiate.</p>
    <p role="status">{model.loading ? "Loading requests…" : model.message || (model.items.length ? "Review a request to inspect its full meaning." : "No open requests in this result.")}</p>
    <ul className="grid gap-3">{model.items.map(request => <li key={request.id} className="border border-border p-3">
      <a href={apiTokenActionApprovalPath(request.id)!} className="underline">{request.operationId} — {request.id}</a>
      <p>Token: <bdi>{approvalLiteral(request.token.name)}</bdi> ({request.token.id}), created <time dateTime={request.token.createdAt}>{tokenTimestamp(request.token.createdAt)}</time></p>
      <p>Workspace: <bdi>{approvalLiteral(request.organization.name ?? "Name unavailable")}</bdi> ({request.organization.id})</p>
      <p>{request.state}; deadline <time dateTime={request.expiresAt}>{tokenTimestamp(request.expiresAt)}</time></p>
    </li>)}</ul>
    <button type="button" disabled={model.loading} onClick={() => void model.refresh()}>Refresh action requests</button>
  </section>;
}

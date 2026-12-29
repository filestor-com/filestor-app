"use client";
import { API_TOKEN_SCOPE_PRESENTATIONS, tokenTimestamp } from "@/lib/api-token-ui";
import { API_TOKENS_SETTINGS_PATH } from "@/lib/settings-sections";
import { useApiTokenIssuance } from "./use-api-token-issuance";
import { ApiTokenReauthForm } from "./api-token-reauth-form";
import { ApiTokenSecretDialog } from "./api-token-secret-dialog";
import { useApiTokenReviewDestination } from "./use-api-token-review-destination";
export function ApiTokenReview() {
  const model = useApiTokenReviewDestination();
  if (model.state === "mint") return <ApiTokenMintReview />;
  return <main className="mx-auto grid max-w-2xl gap-4 p-6"><h1 className="text-xl font-title font-medium">Review verification request</h1><p role="status">{model.state === "error" ? model.message : model.state === "action" ? "Opening action approval…" : "Checking verification request…"}</p>{model.state === "error" && <button type="button" onClick={() => void model.refresh()}>Retry verification check</button>}</main>;
}
function ApiTokenMintReview() {
  const model = useApiTokenIssuance(), { review, phase } = model.flow;
  return <main className="mx-auto grid min-h-screen max-w-2xl content-start gap-5 p-6 text-text-primary">
    <h1 ref={model.heading} tabIndex={-1} className="text-xl font-title font-medium">Review API token request</h1>
    {/* Live regions stay mounted so a newly inserted message is announced. */}
    <p id="token-review-message" role="status">{model.flow.message}</p>
    <p role="status">{model.busy ? phase === "creating" ? "Creating token…" : phase === "canceling" ? "Canceling request…" : phase === "authenticating" ? "Checking verification…" : phase === "external" ? "Opening Google verification…" : "Checking token request…" : ""}</p>
    {review && <section aria-label="Immutable token request" className="grid gap-2 rounded-lg border border-border p-4">
      <h2 className="font-semibold">{review.name}</h2><p className="break-all">Workspace: {review.organizationId}</p><p className="break-all">Request: {review.intentId}</p>
      <ul className="list-disc pl-5">{review.scopes.map(scope => <li key={scope} className="break-words">{API_TOKEN_SCOPE_PRESENTATIONS[scope].label} ({scope}): {API_TOKEN_SCOPE_PRESENTATIONS[scope].effect}</li>)}</ul>
      {!review.scopes.length && <p>No operation scopes selected.</p>}<p>Expires: <time dateTime={review.expiresAt} title={review.expiresAt}>{tokenTimestamp(review.expiresAt)}</time></p>
      <p>Current membership, permissions, account state and billing still apply.</p>
      {review.phase === "verified" && review.proofExpiresAt ? <p>Verification expires: <time dateTime={review.proofExpiresAt}>{tokenTimestamp(review.proofExpiresAt)}</time></p> : <p>Verification is time-limited. Refreshing does not extend it.</p>}
    </section>}
    {phase === "review" && !model.flow.accepted && <button type="button" onClick={model.accept}>Continue with this request</button>}
    <ApiTokenReauthForm key={`${review?.intentId}:${review?.phase}:${phase}`} model={model} />
    {phase === "review" && review?.phase === "oauth" && <p>Google verification is unfinished. Refresh status after returning, or cancel this request before restarting.</p>}
    {phase === "review" && review?.phase === "verified" && <button type="button" disabled={!model.canCreate} onClick={() => void model.create()} className="rounded-lg bg-accent p-3 text-text-on-accent disabled:opacity-50">Create token</button>}
    {!["revealing", "createUnknown", "cancelUnknown", "done"].includes(phase) && <div className="flex flex-wrap gap-4"><button type="button" disabled={model.busy} onClick={() => void model.refresh()}>Refresh verification status</button>{review && <button type="button" disabled={model.busy} onClick={() => void model.cancel()}>Cancel token request</button>}</div>}
    <a href={API_TOKENS_SETTINGS_PATH} className="underline">Return to API tokens</a>
    <ApiTokenSecretDialog model={model} />
  </main>;
}

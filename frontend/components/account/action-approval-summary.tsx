import type { ActionApprovalSummary } from "@/lib/action-approval-display";

/** Literal presentation only; the approval ViewModel owns remote state and consent. */
export function ActionApprovalSummaryView({ summary }: { summary: ActionApprovalSummary }) {
  return <section aria-label="Requested action" className="grid gap-3 rounded-lg border border-border p-4">
    <h2 className="font-semibold">{summary.title}</h2>
    <p>{summary.effect}</p>
    {summary.consequences.map((message, index) => <p key={index}>{message}</p>)}
    <dl className="grid gap-2">{summary.fields.map((field, index) => <div key={index}>
      <dt className="font-medium">{field.label}</dt>
      <dd className="break-all whitespace-pre-wrap">{field.copyable
        ? <label className="block">Select and copy the full {field.label.toLowerCase()}.<textarea readOnly aria-label={field.label} value={field.value} rows={2} spellCheck={false} className="block w-full select-text font-mono" onFocus={event => event.currentTarget.select()} /></label>
        : <bdi dir="auto">{field.value}</bdi>}</dd>
    </div>)}</dl>
  </section>;
}

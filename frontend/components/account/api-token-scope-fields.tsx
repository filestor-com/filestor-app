import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { TOKEN_SCOPE_AREAS, tokenScopeArea, type TokenBoundary, type TokenScopeOption } from "@/lib/api-token-ui";

const boundaries: { id: TokenBoundary; label: string; description: string }[] = [
  { id: "workspace", label: "Selected workspace", description: "These permissions apply within the selected workspace and remain subject to its current access rules." },
  { id: "account", label: "Your account across workspaces", description: "These permissions can affect your account and data outside the selected workspace. They require separately reviewed account authority." },
  { id: "platform", label: "Filestor platform", description: "These permissions can affect the whole Filestor installation. Workspace ownership does not grant platform authority." },
  { id: "auth-admin", label: "Authentication administration", description: "These permissions affect authentication administration. Filestor app administrator status does not grant this authority." },
];
export function ApiTokenScopeFields({ teamRequired, options, selected, onChange, availableBoundaries = [], enabledBoundaries = [], onBoundaryChange }: {
  teamRequired?: boolean; options: TokenScopeOption[]; selected: readonly string[]; onChange: (scope: string, checked: boolean) => void;
  availableBoundaries?: readonly TokenBoundary[]; enabledBoundaries?: readonly TokenBoundary[]; onBoundaryChange?: (boundary: TokenBoundary, checked: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const context = options.find(row => row.scope === "context:read");
  const team = options.find(row => row.scope === "context:team:read");
  const scopeRow = (row: TokenScopeOption) => {
    const id = `token-scope-${row.scope.replace(/:/g, "-")}`;
    return <label key={row.scope} className="flex min-w-0 items-start gap-2 text-sm">
      <input type="checkbox" checked={selected.includes(row.scope)} disabled={(row === team && teamRequired) || (!row.selectable && !selected.includes(row.scope))} onChange={event => onChange(row.scope, event.target.checked)} aria-describedby={`${id}-description`} className="mt-1 accent-accent" />
      <span className="min-w-0"><span className="font-medium">{row.label}{row === team && teamRequired ? " (required)" : ""}</span>{(expanded || (row !== context && row !== team)) && <span className="block break-words text-xs text-text-muted">{row.scope}</span>}
        <span id={`${id}-description`} className="block text-text-secondary">{row.effect}{row.reason && <span className="mt-1 block text-xs">{row.reason}</span>}</span></span>
    </label>;
  };
  return <div className="grid gap-4">
    {context && scopeRow(context)}
    {team && scopeRow(team)}
    {team && selected.includes(team.scope) && selected.includes("context:read") &&
      <p className="text-sm text-text-secondary">This agent can read both lists. Team instructions take precedence. For shared agents, choose team access alone to keep your instructions private.</p>}
    <button type="button" aria-expanded={expanded} aria-controls="token-permissions" onClick={() => setExpanded(!expanded)}
      className="flex min-h-11 w-fit items-center gap-2 text-sm font-medium text-accent">
      Customize permissions <ChevronDown size={16} className={expanded ? "rotate-180" : ""} />
    </button>
    <div id="token-permissions" hidden={!expanded}>
      {expanded && <div className="grid gap-4">
        {boundaries.map(boundary => <fieldset key={boundary.id} className="min-w-0 rounded-[var(--radius-input)] border border-border-subtle p-4">
          <legend className="px-1 font-medium">{boundary.label}</legend>
          <p className="mb-3 text-sm text-text-secondary">{boundary.description}</p>
          {boundary.id !== "workspace" && (availableBoundaries.includes(boundary.id) && onBoundaryChange
            ? <label className="mb-3 flex gap-2 text-sm"><input type="checkbox" checked={enabledBoundaries.includes(boundary.id)} onChange={event => onBoundaryChange(boundary.id, event.target.checked)} className="mt-1 accent-accent" />
                <span>Enable account-wide permissions for this token<span className="block text-text-secondary">Selected permissions below act as you across every workspace, not only the selected one, and stay tied to this workspace membership. Turning this off removes them.</span></span></label>
            : <label className="mb-3 flex gap-2 text-sm text-text-muted"><input type="checkbox" checked={false} disabled readOnly />Enable this wider boundary (not available in this interface)</label>)}
          {boundary.id === "workspace"
            // Grouped by area (docs/design/api-token-creation-simplified.md § 6, T2).
            ? <div className="grid gap-4">{TOKEN_SCOPE_AREAS.map(area => {
                const rows = options.filter(row => row !== context && row !== team && row.boundary === "workspace" && tokenScopeArea(row.scope) === area.id);
                if (rows.length === 0) return null;
                const headingId = `token-scope-area-${area.id}`;
                return <div key={area.id} role="group" aria-labelledby={headingId}>
                  <h4 id={headingId} className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">{area.label}</h4>
                  <div className="grid gap-3 sm:grid-cols-2">{rows.map(row => scopeRow(row))}</div>
                </div>;
              })}</div>
            : <div className="grid gap-3 sm:grid-cols-2">{options.filter(row => row.boundary === boundary.id).map(row => scopeRow(row))}</div>}
        </fieldset>)}
        <p className="text-sm text-text-secondary">Every token stays tied to the exact issuing workspace membership, including permissions with a wider reach. Future permissions are never added automatically.</p>
      </div>}
    </div>
  </div>;
}

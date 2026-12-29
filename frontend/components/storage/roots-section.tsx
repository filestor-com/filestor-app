"use client";

import type { StorageAgent, StorageRoot } from "@/lib/api";
import type { CorsState, VersioningState } from "./use-storage-admin";

type ProbeState<T> = Record<string, T | "loading">;

/** "Connected storage" — the roots table with per-root CORS + versioning
 *  chips and the Remove affordance. Props-driven view; all state and
 *  handlers come from `useStorageAdmin`. */
export function RootsSection({
  roots,
  agents,
  canManage,
  versioning,
  cors,
  busy,
  onToggleVersioning,
  onRemove,
}: {
  roots: StorageRoot[];
  agents: StorageAgent[];
  canManage: boolean;
  versioning: ProbeState<VersioningState>;
  cors: ProbeState<CorsState>;
  busy: string | null;
  onToggleVersioning: (root: StorageRoot) => void;
  onRemove: (root: StorageRoot) => void;
}) {
  return (
    <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-text-primary">Connected storage</h2>
        <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
          {roots.length} connected
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {roots.length > 0 ? (
          roots.map((root) => (
            <div
              key={root.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary px-4 py-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-text-primary">{root.name}</span>
                  <span className="rounded-full bg-bg-hover px-2 py-0.5 text-xs uppercase text-text-secondary">
                    {root.provider}
                  </span>
                  {root.readMode === "restricted" && (
                    <span
                      className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs uppercase text-amber-700"
                      title="Reads on this root are gated by group ACLs"
                    >
                      restricted
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate text-sm text-text-secondary">
                  {root.provider === "r2"
                    ? `${root.r2Bucket ?? ""}${root.r2Prefix ? `/${root.r2Prefix}` : ""}`
                    : root.provider === "agent"
                      ? `${agents.find((a) => a.id === root.agentId)?.name ?? "agent"}: ${root.agentRootPath ?? ""}`
                      : root.path}
                </div>
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* CORS chip — only meaningful for R2/S3. Three
                      states: green OK (bucket allows our origin for
                      GET), red Missing (we know rules don't cover us),
                      amber Unknown (probe couldn't get a definitive
                      answer — usually the API token can't read CORS
                      AND the object-level preflight didn't confirm).
                      Hidden for agent roots. */}
                  {(() => {
                    const c = cors[root.id];
                    if (!c || c === "loading" || !c.supported) return null;
                    const ok = c.matchesAppOrigin;
                    // Probed via object preflight and didn't confirm
                    // → "Unknown" not "Missing": we couldn't read the
                    // bucket rules to know for sure either way.
                    const unknown = !ok && c.source === "object" && Boolean(c.reason);
                    const tooltip = ok
                      ? c.source === "object"
                        ? `Object-level preflight confirms ${c.expectedOrigin} is allowed. Bucket rule contents weren't readable, but the browser-truth answer is green.`
                        : `CORS allows ${c.expectedOrigin} for GET — image/video/PDF previews work in-app.`
                      : unknown
                        ? `Couldn't determine CORS. ${c.reason} If previews work in the explorer, the bucket is fine; if not, configure CORS for ${c.expectedOrigin} with GET.`
                        : c.reason
                          ? `CORS check failed: ${c.reason}`
                          : !c.configured
                            ? `No CORS rules on this bucket. Previews need: AllowedOrigins=["${c.expectedOrigin}"], AllowedMethods=["GET"].`
                            : `CORS configured but missing this app's origin. Current: ${c.configuredOrigins.join(", ") || "(none)"}. Expected: ${c.expectedOrigin} with GET.`;
                    const chipClass = ok
                      ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700"
                      : unknown
                        ? "border-amber-500/40 bg-amber-500/5 text-amber-700"
                        : "border-red-500/40 bg-red-500/5 text-red-600";
                    const label = ok ? "OK" : unknown ? "Unknown" : "Missing";
                    return (
                      <span
                        title={tooltip}
                        className={"rounded-[var(--radius-button)] border px-3 py-1.5 text-xs font-medium " + chipClass}
                      >
                        CORS: {label}
                      </span>
                    );
                  })()}
                  {/* Versioning toggle — only S3 buckets support it. The
                      backend reports R2 (501 from the versioning API) and
                      agent backends as unsupported, and we hide the button
                      rather than show a disabled stub. The chip beside the
                      toggle reflects the live bucket state. */}
                  {(() => {
                    const v = versioning[root.id];
                    if (!v || v === "loading") return null;
                    // Hide the chip entirely when the provider can't
                    // host versioning (agent-backed OR R2 — Cloudflare
                    // doesn't implement bucket versioning). There's
                    // nothing the admin can do, so the chip would just
                    // be noise.
                    if (!v.supported) return null;
                    const enabled = v.status === "Enabled";
                    return (
                      <button
                        type="button"
                        aria-label={enabled ? `Suspend versioning on ${root.name}` : `Enable versioning on ${root.name}`}
                        disabled={busy === `ver-${root.id}`}
                        onClick={() => onToggleVersioning(root)}
                        title={
                          v.status === "Suspended"
                            ? "Existing versions are still in the bucket; lifecycle rules may expire them"
                            : v.status === "Disabled"
                              ? "Versioning has never been enabled on this bucket"
                              : "Every PUT creates a new version; every delete becomes a delete marker. Versioning increases storage cost — configure a lifecycle rule to expire old versions."
                        }
                        className={
                          "rounded-[var(--radius-button)] border px-3 py-1.5 text-xs font-medium hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60 " +
                          (enabled
                            ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700"
                            : "border-border bg-bg-secondary text-text-secondary")
                        }
                      >
                        {busy === `ver-${root.id}`
                          ? "Saving..."
                          : `Versioning: ${enabled ? "On" : v.status === "Suspended" ? "Suspended" : "Off"}`}
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    aria-label={`Remove storage ${root.name}`}
                    onClick={() => onRemove(root)}
                    className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-xs font-medium text-danger hover:bg-red-500/5 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          ))
        ) : (
          <div className="rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-primary px-4 py-5 text-sm text-text-secondary">
            No connected storage.
          </div>
        )}
      </div>
    </section>
  );
}

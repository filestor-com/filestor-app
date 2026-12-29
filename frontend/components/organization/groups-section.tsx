"use client";

import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import type { StorageRoot } from "@/lib/api";
import { useGroupManagement } from "./use-group-management";
import { Dialog } from "@/components/ui/dialog";
import { AclGrantDialog } from "./acl-grant-dialog";

interface GroupsSectionProps {
  /** Members of the active org — needed for the "add member to group" picker. */
  orgMembers: Array<{ userId: string; user: { id: string; name?: string | null; email?: string | null } }>;
  /** Storage roots in the active org — needed for the ACL picker. */
  roots: StorageRoot[];
  /** Caller has admin/owner role; gates create/delete buttons. */
  canManage: boolean;
}

export function GroupsSection({ orgMembers, roots, canManage }: GroupsSectionProps) {
  const {
    groups, loading, error, setError, busy, newGroupName, setNewGroupName, createOpen,
    setCreateOpen, expanded, memberPicker, setMemberPicker, grantingFor, setGrantingFor,
    toggleExpand, handleCreate, handleDelete, handleAddMember, handleRemoveMember, handleSetAcl,
    handleRemoveAcl
  } = useGroupManagement();

  if (loading) {
    return <div className="text-sm text-text-secondary">Loading groups…</div>;
  }

  return (
    <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Groups</h2>
          <p className="mt-0.5 text-xs text-text-secondary">
            Bundle members and grant them <strong>read</strong> access to folders on restricted
            roots. Grants never let anyone edit — that comes from each member&apos;s organization role.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setNewGroupName("");
              setError("");
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100"
          >
            <Plus size={14} /> Add group
          </button>
        )}
      </div>

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-6 py-2 text-xs text-red-700">{error}</div>
      )}

      <div className="divide-y divide-border-subtle">
        {groups.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-text-secondary">
            No groups yet. Create one above to grant a set of members access to specific storage roots.
          </div>
        ) : (
          groups.map((g) => {
            const exp = expanded[g.id];
            return (
              <div key={g.id} className="px-6 py-3">
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => { void toggleExpand(g.id); }}
                    className="flex flex-1 items-center gap-2 text-left"
                  >
                    {exp ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span className="font-medium text-text-primary">{g.name}</span>
                    <span className="text-xs text-text-muted">
                      {g.memberCount} member{g.memberCount === 1 ? "" : "s"} · {g.aclCount} root{g.aclCount === 1 ? "" : "s"}
                    </span>
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => { void handleDelete(g.id); }}
                      disabled={busy === `delete-${g.id}`}
                      aria-label={`Delete group ${g.name}`}
                      className="rounded-[var(--radius-button)] border border-red-500/40 px-2.5 py-1 text-xs text-danger hover:bg-red-500/5 disabled:opacity-60"
                    >
                      {busy === `delete-${g.id}` ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>

                {exp && (
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    {/* Members */}
                    <div className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary p-3">
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
                        Members
                      </div>
                      {exp.loading ? (
                        <div className="text-xs text-text-secondary">Loading…</div>
                      ) : exp.members.length === 0 ? (
                        <div className="text-xs text-text-secondary">No members yet.</div>
                      ) : (
                        <ul className="space-y-1">
                          {exp.members.map((m) => (
                            <li key={m.userId} className="flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0 truncate">
                                <span className="text-text-primary">{m.userName ?? m.userEmail ?? m.userId}</span>
                                {m.userEmail && m.userName && (
                                  <span className="ml-1 text-text-muted">({m.userEmail})</span>
                                )}
                              </div>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => { void handleRemoveMember(g.id, m.userId); }}
                                  disabled={busy === `rm-member-${g.id}-${m.userId}`}
                                  className="rounded p-1 text-danger hover:bg-red-500/10 disabled:opacity-60"
                                  aria-label={`Remove ${m.userName ?? m.userEmail ?? m.userId} from group`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {canManage && (
                        <div className="mt-3 flex items-center gap-2">
                          <select
                            value={memberPicker[g.id] ?? ""}
                            onChange={(e) => setMemberPicker((p) => ({ ...p, [g.id]: e.target.value }))}
                            className="flex-1 rounded-[var(--radius-input)] border border-border-subtle bg-bg-primary px-2 py-1 text-xs"
                          >
                            <option value="">Add member…</option>
                            {orgMembers
                              .filter((m) => !exp.members.some((existing) => existing.userId === m.user.id))
                              .map((m) => (
                                <option key={m.user.id} value={m.user.id}>
                                  {m.user.name || m.user.email || m.user.id}
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => { void handleAddMember(g.id); }}
                            disabled={busy === `add-member-${g.id}`}
                            className="rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                          >
                            Add
                          </button>
                        </div>
                      )}
                    </div>

                    {/* ACLs */}
                    <div className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary p-3">
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
                        Storage root access
                      </div>
                      {exp.loading ? (
                        <div className="text-xs text-text-secondary">Loading…</div>
                      ) : exp.acls.length === 0 ? (
                        <div className="text-xs text-text-secondary">No roots granted.</div>
                      ) : (
                        <ul className="space-y-1">
                          {exp.acls.map((a) => (
                            <li key={`${a.rootId}::${a.path}`} className="flex items-center justify-between gap-2 text-xs">
                              <div className="min-w-0 truncate">
                                <span className="text-text-primary">{a.rootName ?? a.rootId}</span>
                                <span className="ml-1 text-text-muted">
                                  {a.path ? `/${a.path}` : " · whole root"}
                                </span>
                                <span className="ml-2 rounded-full bg-bg-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-secondary">
                                  read
                                </span>
                              </div>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => { void handleRemoveAcl(g.id, a.rootId, a.path); }}
                                  disabled={busy === `rm-acl-${g.id}-${a.rootId}-${a.path}`}
                                  className="rounded p-1 text-danger hover:bg-red-500/10 disabled:opacity-60"
                                  aria-label={`Revoke access to ${a.rootName ?? a.rootId}${a.path ? `/${a.path}` : ""}`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {canManage && (
                        <div className="mt-3">
                          <button
                            type="button"
                            onClick={() => {
                              setError("");
                              setGrantingFor(g);
                            }}
                            disabled={roots.length === 0}
                            className="inline-flex items-center gap-1.5 rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                          >
                            <Plus size={12} /> Grant access
                          </button>
                          {roots.length === 0 && (
                            <p className="mt-1 text-xs text-text-muted">
                              Add a storage root first to grant access.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {grantingFor && canManage && (
        <AclGrantDialog
          open={true}
          onClose={() => setGrantingFor(null)}
          roots={roots}
          groupName={grantingFor.name}
          busy={busy === `set-acl-${grantingFor.id}`}
          onSubmit={(args) => handleSetAcl(grantingFor.id, args)}
        />
      )}

      <Dialog open={createOpen && canManage} onClose={() => setCreateOpen(false)} title="Add group">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreate();
          }}
          className="grid gap-4"
        >
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Name</span>
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Engineering"
              autoFocus
              required
              maxLength={100}
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </label>
          <p className="text-xs text-text-secondary">
            After creating the group, expand it in the list to add members and grant access to
            storage roots.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newGroupName.trim() || busy === "create"}
              className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === "create" ? "Creating..." : "Create group"}
            </button>
          </div>
        </form>
      </Dialog>
    </section>
  );
}

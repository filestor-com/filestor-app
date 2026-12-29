"use client";

import { useRef } from "react";
import { PageHeader } from "@/components/shell/page-header";
import { Check, Pencil, UserPlus, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { useAnchorArrival } from "@/components/settings/use-anchor-arrival";
import { INVITE_MEMBERS_ANCHOR } from "@/lib/settings-sections";

const ROLE_BADGE_CLASSES: Record<string, string> = {
  owner: "bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/30",
  admin: "bg-violet-500/10 text-violet-700 ring-1 ring-violet-500/30",
  editor: "bg-blue-500/10 text-blue-700 ring-1 ring-blue-500/30",
  viewer: "bg-bg-hover text-text-secondary ring-1 ring-border-subtle",
};

function roleBadgeClass(role: string): string {
  return ROLE_BADGE_CLASSES[role] ?? "bg-bg-hover text-text-secondary ring-1 ring-border-subtle";
}
import { formatDate } from "@/lib/format";
import type { OrganizationRole } from "@/lib/api";
import { Dialog } from "@/components/ui/dialog";
import { GroupsSection } from "@/components/organization/groups-section";
import { useOrganizationSettings } from "@/components/organization/use-organization-settings";

const MANAGEABLE_ROLES: Array<Exclude<OrganizationRole, "owner">> = ["viewer", "editor", "admin"];

export default function OrganizationPage() {
  const {
    isPending, organizations, activeOrganization, members, invitations, roots, loading, error,
    busyKey, newOrganizationName, setNewOrganizationName, inviteEmail, setInviteEmail, inviteRole,
    setInviteRole, inviteOpen, setInviteOpen, nameDraft, setNameDraft, plan, transferTarget,
    transferPassword, setTransferPassword, transferError, activeOrganizationId, currentUserId,
    canManageMembers, canCreateOrganizations, isOwner, pendingInvitations, openInvitationCount, handleCreateOrganization,
    handleSwitchOrganization, handleInviteMember, handleUpdateRole, handleRemoveMember,
    handleCancelInvitation, handleResendInvitation, openTransferDialog, closeTransferDialog, handleConfirmTransfer,
    openOrgRename, cancelOrgRename, handleSaveOrgName, canInvite
  } = useOrganizationSettings();
  const teamSection = useRef<HTMLElement>(null);
  const teamHeading = useRef<HTMLHeadingElement>(null);
  // The sidebar's "Invite members" (`#invite`, docs/design/ui-refresh.md
  // § 4.2): open the Invite member dialog when this workspace can invite;
  // otherwise bring the Team card, which says why it cannot, into view.
  useAnchorArrival(INVITE_MEMBERS_ANCHOR, () => {
    if (canInvite) {
      setInviteOpen(true);
      // The fragment has done its job: drop it (keeping the entry's state,
      // which the router and the shell's history tracking keep there), so a
      // reload or a return to this entry does not open the dialog again.
      const url = new URL(window.location.href);
      if (url.hash === `#${INVITE_MEMBERS_ANCHOR}`) {
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
      }
      return;
    }
    teamSection.current?.scrollIntoView?.({ block: "start" });
    teamHeading.current?.focus({ preventScroll: true });
  }, !isPending && !loading);

  if (isPending || loading) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading organization settings...</div>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader title="Organization" meta="Manage your organization." />

        {error && (
          <div className="rounded-[var(--radius-panel)] border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <section
          ref={teamSection}
          id={INVITE_MEMBERS_ANCHOR}
          className="scroll-mt-4 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
            <div className="min-w-0 flex-1">
              {nameDraft !== null && activeOrganization && canManageMembers ? (
                <form onSubmit={(event) => { event.preventDefault(); void handleSaveOrgName(); }} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    aria-label="Organization name"
                    autoFocus
                    className="min-w-0 flex-1 rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-1.5 text-base font-semibold text-text-primary outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    aria-label="Save organization name"
                    disabled={!nameDraft.trim() || busyKey === "rename-organization"}
                    className="rounded-[var(--radius-button)] bg-accent p-1.5 text-text-on-accent hover:bg-accent-hover disabled:opacity-60"
                  >
                    <Check size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label="Cancel rename"
                    onClick={cancelOrgRename}
                    className="rounded-[var(--radius-button)] border border-border p-1.5 text-text-secondary hover:bg-bg-hover"
                  >
                    <X size={16} />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 ref={teamHeading} tabIndex={-1} className="text-base font-semibold text-text-primary focus:outline-none">Team</h2>
                  <span className="text-sm text-text-muted">·</span>
                  <span className="text-sm text-text-secondary">
                    {activeOrganization?.name ?? "No active organization"}
                  </span>
                  {activeOrganization && canManageMembers && (
                    <button
                      type="button"
                      aria-label="Edit organization name"
                      onClick={openOrgRename}
                      className="rounded-full p-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-text-primary"
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3">
              {activeOrganization && (
                <span className="text-xs text-text-muted">
                  {members.length} member{members.length === 1 ? "" : "s"}
                  {plan === "team" && openInvitationCount > 0
                    ? ` · ${openInvitationCount} pending`
                    : ""}
                </span>
              )}
              {canInvite && (
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-button)] border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-100"
                >
                  <UserPlus size={14} />
                  Invite member
                </button>
              )}
              {activeOrganization && canManageMembers && plan === "individual" && (
                <span className="text-xs text-text-muted">
                  Inviting members isn't available on the Individual plan.
                </span>
              )}
            </div>
          </div>

          {activeOrganization ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border-subtle text-xs uppercase tracking-wide text-text-muted">
                    <th className="px-6 py-3 font-medium">Member</th>
                    <th className="px-3 py-3 font-medium">Role</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Joined / Expires</th>
                    <th className="px-6 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => {
                    const isCurrentUser = member.userId === currentUserId;
                    const isMemberOwner = member.role === "owner";

                    return (
                      <tr
                        key={`m-${member.id}`}
                        className="border-b border-border-subtle/70 transition-colors hover:bg-bg-hover/40"
                      >
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-3">
                            <Avatar
                              name={member.user.name || member.user.email}
                              size={32}
                              variant={isCurrentUser ? "accent" : "stable"}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-text-primary">
                                {member.user.name}
                                {isCurrentUser && <span className="ml-1.5 text-xs text-text-muted">(you)</span>}
                              </div>
                              <div className="truncate text-xs text-text-secondary">{member.user.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {isMemberOwner ? (
                            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${roleBadgeClass("owner")}`}>
                              owner
                            </span>
                          ) : canManageMembers && !isCurrentUser ? (
                            <select
                              aria-label={`role-${member.user.email}`}
                              value={member.role}
                              disabled={busyKey === `role-${member.id}`}
                              onChange={(event) => {
                                void handleUpdateRole(member.id, event.target.value as Exclude<OrganizationRole, "owner">);
                              }}
                              className="rounded-full border border-border-subtle bg-bg-primary px-3 py-1 text-xs font-medium outline-none focus:border-accent"
                            >
                              {MANAGEABLE_ROLES.map((role) => (
                                <option key={role} value={role}>
                                  {role}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${roleBadgeClass(member.role)}`}>
                              {member.role}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            Active
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs text-text-secondary">{formatDate(member.createdAt)}</td>
                        <td className="px-6 py-3">
                          <div className="flex justify-end gap-2">
                            {isOwner && !isCurrentUser && !isMemberOwner && (
                              <button
                                type="button"
                                disabled={busyKey === `transfer-${member.id}`}
                                onClick={() => openTransferDialog(member)}
                                className="rounded-[var(--radius-button)] border border-amber-500/30 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {busyKey === `transfer-${member.id}` ? "Transferring..." : "Transfer Ownership"}
                              </button>
                            )}
                            {canManageMembers && !isCurrentUser && !isMemberOwner && (
                              <button
                                type="button"
                                disabled={busyKey === `remove-${member.id}`}
                                onClick={() => { void handleRemoveMember(member.id); }}
                                className="rounded-[var(--radius-button)] border border-red-500/30 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {busyKey === `remove-${member.id}` ? "Removing..." : "Remove"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {canManageMembers && plan === "team" && pendingInvitations.map((invitation) => {
                    const invitationId = invitation.id;
                    return (
                      <tr
                        key={`i-${invitationId ?? invitation.email}`}
                        className="border-b border-border-subtle/70 transition-colors hover:bg-bg-hover/40"
                      >
                        <td className="px-6 py-3">
                          <div className="flex items-center gap-3">
                            <Avatar name={invitation.email} size={32} />
                            <div className="min-w-0">
                              <div className="truncate text-text-primary">{invitation.email}</div>
                              <div className="text-xs text-text-muted">{invitation.expired ? "Invitation expired" : "Invitation pending"}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${roleBadgeClass(invitation.role)}`}>
                            {invitation.role}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          {invitation.expired ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-bg-hover px-2.5 py-1 text-xs font-medium text-text-secondary">
                              <span className="h-1.5 w-1.5 rounded-full bg-text-muted" />
                              Expired
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              Pending
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-text-secondary">
                          {invitation.expired ? "Expired" : "Expires"} {formatDate(invitation.expiresAt)}
                        </td>
                        <td className="px-6 py-3">
                          <div className="flex justify-end gap-2">
                            {invitationId !== null && invitation.resendable && (
                              <button
                                type="button"
                                disabled={busyKey === `resend-${invitationId}`}
                                onClick={() => { void handleResendInvitation(invitationId); }}
                                className="rounded-[var(--radius-button)] border border-blue-200 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {busyKey === `resend-${invitationId}` ? "Resending..." : "Resend"}
                              </button>
                            )}
                            {invitationId !== null && (
                              <button
                                type="button"
                                disabled={busyKey === `cancel-${invitationId}`}
                                onClick={() => { void handleCancelInvitation(invitationId); }}
                                className="rounded-[var(--radius-button)] border border-red-500/30 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {busyKey === `cancel-${invitationId}` ? "Canceling..." : "Cancel"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="m-5 rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-primary px-4 py-5 text-sm text-text-secondary">
              Create or switch to an organization to manage invitations and member roles.
            </div>
          )}
        </section>

        {/* Groups reads are admin/owner-gated on the backend (the group
            list + ACL grant map disclose the org's access structure), so
            don't render the section at all for lower roles — it would
            only surface a 403 error. */}
        {activeOrganization && canManageMembers && (
          <GroupsSection
            orgMembers={members.map((m) => ({ userId: m.userId, user: m.user }))}
            roots={roots}
            canManage={canManageMembers}
          />
        )}

        {/* Organization switcher + Create-Organization card are an
            admin/owner surface — viewers/editors join workspaces via
            invitation and don't need to manage org membership from
            this page. Gate on canManageMembers (true for admin/owner)
            so the section disappears entirely for lower roles, even
            if they happen to belong to multiple orgs (in which case
            switching lives... TBD, currently nowhere else — flag if
            we need a separate switcher UI in the title bar later). */}
        {canManageMembers && organizations.length > 1 && (
        <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
          <div className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Organizations</h2>
              <span className="rounded-full bg-bg-hover px-3 py-1 text-xs text-text-secondary">
                {organizations.length} total
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {organizations.map((organization) => {
                const isActive = organization.id === activeOrganizationId;
                return (
                  <div
                    key={organization.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border-subtle bg-bg-primary px-4 py-3"
                  >
                    <div>
                      <div className="font-medium">{organization.name}</div>
                      <div className="text-sm text-text-secondary">{organization.slug}</div>
                    </div>
                    <button
                      type="button"
                      disabled={isActive || busyKey === `switch-${organization.id}`}
                      onClick={() => { void handleSwitchOrganization(organization.id); }}
                      className="rounded-[var(--radius-button)] border border-border px-3 py-1.5 text-sm hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isActive ? "Active" : busyKey === `switch-${organization.id}` ? "Switching..." : "Switch"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {canCreateOrganizations ? (
            <form
              onSubmit={(event) => { event.preventDefault(); void handleCreateOrganization(); }}
              className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5"
            >
              <h2 className="text-lg font-semibold">Create Organization</h2>
              <div className="mt-4 space-y-3">
                <input
                  type="text"
                  value={newOrganizationName}
                  onChange={(event) => setNewOrganizationName(event.target.value)}
                  placeholder="Operations Workspace"
                  className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={!newOrganizationName.trim() || busyKey === "create-organization"}
                  className="w-full rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busyKey === "create-organization" ? "Creating..." : "Create Organization"}
                </button>
              </div>
            </form>
          ) : (
            <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
              <h2 className="text-lg font-semibold">Create Organization</h2>
              <p className="mt-1 text-sm text-text-secondary">
                Only admins and owners can create additional organizations.
              </p>
            </section>
          )}
        </section>
        )}
      </div>

      {canManageMembers && activeOrganization && plan === "team" && (
      <Dialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite member"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleInviteMember();
          }}
          className="grid gap-4"
        >
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Email</span>
            <input
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="teammate@example.com"
              autoFocus
              required
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </label>
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Role</span>
            <select
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as Exclude<OrganizationRole, "owner">)}
              aria-describedby="invite-owner-hint"
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
            >
              {MANAGEABLE_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </label>
          {/* FIX-15: a workspace has one owner, made by transfer, not by invitation. */}
          <p id="invite-owner-hint" className="-mt-2 text-xs text-text-muted">
            A workspace has one owner, so you can&apos;t invite one. To make someone the owner, invite
            them, then once they&apos;ve joined the owner chooses Transfer Ownership on their row in Team.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!inviteEmail.trim() || busyKey === "invite-member"}
              className="rounded-[var(--radius-button)] bg-accent px-4 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyKey === "invite-member" ? "Sending..." : "Send invite"}
            </button>
          </div>
        </form>
      </Dialog>
      )}

      <Dialog
        open={transferTarget !== null}
        onClose={closeTransferDialog}
        title="Confirm ownership transfer"
      >
        <form onSubmit={(event) => { event.preventDefault(); void handleConfirmTransfer(); }} className="grid gap-4">
          <p className="text-sm text-text-secondary">
            You're about to transfer ownership of this organization to{" "}
            <span className="font-medium text-text-primary">{transferTarget?.user.email}</span>.
            This action cannot be undone — once promoted, only the new owner can
            transfer it back. Enter your current password to confirm.
          </p>
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Current password</span>
            <input
              type="password"
              value={transferPassword}
              onChange={(event) => setTransferPassword(event.target.value)}
              autoFocus
              required
              autoComplete="current-password"
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </label>
          {transferError && (
            <p className="text-sm text-red-600" role="alert">{transferError}</p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeTransferDialog}
              className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm text-text-secondary hover:bg-bg-hover"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!transferPassword || busyKey === `transfer-${transferTarget?.id ?? ""}`}
              className="rounded-[var(--radius-button)] bg-amber-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyKey === `transfer-${transferTarget?.id ?? ""}` ? "Transferring..." : "Transfer ownership"}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

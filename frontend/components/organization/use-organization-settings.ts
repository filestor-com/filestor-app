import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppSession } from "@/lib/auth-client";
import {
  canCreateOrganizations as roleCanCreateOrganizations,
  canManageMembers as roleCanManageMembers,
  effectiveWorkspaceRole,
  isOwner as roleIsOwner,
} from "@/lib/permissions";
import type {
  ActiveOrganization, OrganizationInvitationListItem, OrganizationMember,
  OrganizationRole, OrganizationSummary, StorageRoot,
} from "@/lib/api";
import { useOrgActions, useRefreshWorkspaceOrganizations, useRootActions } from "@/lib/hooks";
import { settingsSection } from "@/lib/settings-sections";
import { useWorkspaceSwitch } from "@/components/shell/use-workspace-switch";

/** The roles the Invite member dialog offers, so the ones Resend can repeat. */
const RESENDABLE_ROLES = ["viewer", "editor", "admin"] as const satisfies ReadonlyArray<Exclude<OrganizationRole, "owner">>;

export function useOrganizationSettings() {
  const orgActions = useOrgActions();
  const rootActions = useRootActions();
  const refreshWorkspaceOrganizations = useRefreshWorkspaceOrganizations();
  const workspaceSwitch = useWorkspaceSwitch();
  const appSession = useAppSession();
  const { data: session, isPending } = appSession;
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [activeOrganization, setActiveOrganization] = useState<ActiveOrganization | null>(null);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitationListItem[]>([]);
  // Roots are surfaced here for the Groups → ACL picker (admins choose
  // which storage roots a group can read/write).
  const [roots, setRoots] = useState<StorageRoot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [newOrganizationName, setNewOrganizationName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<OrganizationRole, "owner">>("editor");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [plan, setPlan] = useState<"individual" | "team">("team");
  // Step-up auth for ownership transfer: rather than acting on the
  // session cookie alone, we collect the owner's current password and
  // post it with the transfer. See backend route docstring for the
  // threat model.
  const [transferTarget, setTransferTarget] = useState<OrganizationMember | null>(null);
  const [transferPassword, setTransferPassword] = useState("");
  const [transferError, setTransferError] = useState<string | null>(null);

  const activeOrganizationId = session?.session?.activeOrganizationId ?? null;
  const currentUserId = session?.user?.id ?? null;
  // The looked-up workspace role, or null until it resolves: an unresolved
  // base `admin` requests no invitations and enables no management
  // (docs/design/role-resolved-least-privilege.md).
  const currentRole = effectiveWorkspaceRole(appSession) as OrganizationRole | null;
  const canManageMembers = roleCanManageMembers(currentRole);
  const canCreateOrganizations = roleCanCreateOrganizations(currentRole);
  const isOwner = roleIsOwner(currentRole);

  const scopeKey = JSON.stringify([currentUserId, session?.session?.id, activeOrganizationId, currentRole]);
  const scope = useMemo(() => ({ key: scopeKey }), [scopeKey]);
  const scopeRef = useRef(scope);
  useLayoutEffect(() => { scopeRef.current = scope; }, [scope]);
  const mounted = useRef(false);
  const loadGeneration = useRef(0);
  const [dataScope, setDataScope] = useState<typeof scope | null>(null);
  const scopeCurrent = () => mounted.current && scopeRef.current === scope;

  const loadData = useCallback(async () => {
    if (!currentUserId || !mounted.current || scopeRef.current !== scope) return;
    const started = ++loadGeneration.current;
    const current = () => mounted.current && scopeRef.current === scope && started === loadGeneration.current;

    setLoading(true);
    setError(null);

    try {
      // Commit the switcher data independently: active-org details can fail
      // while the user still needs the organization list to recover by
      // switching workspaces. The request still starts alongside the detail
      // calls below.
      const organizationsPromise = orgActions.list().then((result) => {
        if (current()) setOrganizations(result);
        return result;
      });

      if (!activeOrganizationId) {
        await organizationsPromise;
        if (!current()) return;
        setRoots([]);
        setPlan("team");
        setActiveOrganization(null);
        setMembers([]);
        setInvitations([]);
        return;
      }

      const [, activeResult, membersResult, invitationsResult, rootsResult, planResult] = await Promise.all([
        organizationsPromise,
        orgActions.getActive(),
        orgActions.listMembers(),
        canManageMembers ? orgActions.listInvitations() : Promise.resolve([] as OrganizationInvitationListItem[]),
        rootActions.list().catch(() => [] as StorageRoot[]),
        orgActions.getPlan().catch(() => ({ plan: "team" as const })),
      ]);
      if (!current()) return;
      setActiveOrganization(activeResult);
      setMembers(membersResult.members);
      setInvitations(invitationsResult);
      setRoots(rootsResult);
      setPlan(planResult.plan);
    } catch (err) {
      if (current()) setError(err instanceof Error ? err.message : "Failed to load organization data");
    } finally {
      if (current()) setLoading(false);
    }
  }, [activeOrganizationId, canManageMembers, currentUserId, scope]);

  useEffect(() => {
    mounted.current = true;
    setDataScope(scope);
    setOrganizations([]);
    setActiveOrganization(null);
    setMembers([]);
    setInvitations([]);
    setRoots([]);
    setPlan("team");
    setError(null);
    setBusyKey(null);
    setLoading(Boolean(currentUserId));
    setInviteEmail("");
    setInviteOpen(false);
    setNameDraft(null);
    setTransferTarget(null);
    setTransferPassword("");
    setTransferError(null);
    if (!isPending && !currentUserId) window.location.href = "/login";
    else if (currentUserId) void loadData();
    return () => { mounted.current = false; loadGeneration.current++; };
  }, [currentUserId, isPending, loadData, scope]);

  // FIX-14: a pending invitation past its expiry can't be accepted and holds
  // no seat; the list marks it expired and offers Resend instead. `expiryClock`
  // is re-read when the next pending invitation expires, so a page left open
  // flips that row without a reload.
  const [expiryClock, setExpiryClock] = useState(() => Date.now());
  useEffect(() => {
    const now = Date.now();
    const next = invitations
      .filter((invitation) => invitation.status === "pending")
      .map((invitation) => new Date(invitation.expiresAt).getTime())
      .filter((expiresAt) => Number.isFinite(expiresAt) && expiresAt > expiryClock)
      .reduce((soonest, expiresAt) => Math.min(soonest, expiresAt), Infinity);
    if (next === Infinity) return;
    // setTimeout's delay is a signed 32-bit millisecond count.
    const timer = setTimeout(() => setExpiryClock(Date.now()), Math.min(Math.max(next - now, 0) + 1, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [invitations, expiryClock]);
  const pendingInvitations = useMemo(() => {
    const now = expiryClock;
    return invitations
      .filter((invitation) => invitation.status === "pending")
      .map((invitation) => {
        const expired = new Date(invitation.expiresAt).getTime() <= now;
        // Resend re-invites at the same role, which the dialog must offer.
        const resendable = expired && invitation.id !== null && (RESENDABLE_ROLES as readonly string[]).includes(invitation.role);
        return { ...invitation, expired, resendable };
      });
  }, [invitations, expiryClock]);
  const openInvitationCount = pendingInvitations.filter((invitation) => !invitation.expired).length;

  async function runAction(actionKey: string, action: (current: () => boolean) => Promise<void>) {
    if (!scopeCurrent()) return;
    setBusyKey(actionKey);
    setError(null);

    try {
      await action(scopeCurrent);
    } catch (err) {
      if (scopeCurrent()) setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      if (scopeCurrent()) setBusyKey(null);
    }
  }

  async function reloadPage() {
    window.location.href = settingsSection("organization").href;
  }

  // Switching and creating use the shell's one command
  // (docs/design/ui-refresh.md § 4.2, Workspace switcher; PR 16b): it
  // drains open work and saves notes first, reloads into the landing page,
  // and its Retry after a create whose switch failed switches to the new
  // organization instead of creating another. Its progress and failures
  // show in the shell's switch dialog.
  async function handleCreateOrganization() {
    if (!canCreateOrganizations || !scopeCurrent()) return;
    const name = newOrganizationName.trim();
    if (!name) return;
    await workspaceSwitch.create(name);
  }

  async function handleSwitchOrganization(organizationId: string) {
    if (!scopeCurrent()) return;
    const name = organizations.find((organization) => organization.id === organizationId)?.name ?? null;
    await workspaceSwitch.switchTo(organizationId, name);
  }

  // The command's progress, as this page's per-button busy state: a switch
  // to a listed organization, else a create (and the switch to the new one).
  const switchTargetId = workspaceSwitch.target?.id ?? null;
  const switchBusyKey = !workspaceSwitch.busy
    ? null
    : switchTargetId && organizations.some((organization) => organization.id === switchTargetId)
      ? `switch-${switchTargetId}`
      : "create-organization";

  async function handleInviteMember() {
    const email = inviteEmail.trim();
    if (!email) return;

    await runAction("invite-member", async (current) => {
      await orgActions.inviteMember({ email, role: inviteRole });
      if (!current()) return;
      setInviteEmail("");
      await loadData();
      if (current()) setInviteOpen(false);
    });
  }

  async function handleUpdateRole(memberId: string, role: Exclude<OrganizationRole, "owner">) {
    await runAction(`role-${memberId}`, async (current) => {
      await orgActions.updateMemberRole({ memberId, role });
      if (!current()) return;
      await loadData();
    });
  }

  async function handleRemoveMember(memberId: string) {
    await runAction(`remove-${memberId}`, async (current) => {
      await orgActions.removeMember(memberId);
      if (!current()) return;
      await loadData();
    });
  }

  /** FIX-14: resend an expired invitation. The invite use case creates a
   *  fresh invitation (new link, new 7-day expiry) under the same plan and
   *  seat checks, then the expired one is canceled. */
  async function handleResendInvitation(invitationId: string) {
    const invitation = pendingInvitations.find((candidate) => candidate.id === invitationId);
    if (!invitation?.resendable) return;
    const role = invitation.role as Exclude<OrganizationRole, "owner">;
    await runAction(`resend-${invitationId}`, async (current) => {
      await orgActions.inviteMember({ email: invitation.email, role });
      if (!current()) return;
      // The new invitation stands even if this fails; reload either way so
      // the list shows it, and the error says the old row is still there.
      try {
        await orgActions.cancelInvitation(invitationId);
      } finally {
        if (current()) await loadData();
      }
    });
  }

  async function handleCancelInvitation(invitationId: string) {
    await runAction(`cancel-${invitationId}`, async (current) => {
      await orgActions.cancelInvitation(invitationId);
      if (!current()) return;
      await loadData();
    });
  }

  function openTransferDialog(member: OrganizationMember) {
    setTransferTarget(member);
    setTransferPassword("");
    setTransferError(null);
  }

  function closeTransferDialog() {
    setTransferTarget(null);
    setTransferPassword("");
    setTransferError(null);
  }

  async function handleConfirmTransfer() {
    if (!transferTarget) return;
    setTransferError(null);
    await runAction(`transfer-${transferTarget.id}`, async (current) => {
      try {
        await orgActions.transferOwnership(transferTarget.id, transferPassword);
        if (!current()) return;
        closeTransferDialog();
        await reloadPage();
      } catch (err) {
        if (current()) setTransferError(err instanceof Error ? err.message : "Password verification failed");
        throw err;
      }
    });
  }

  function openOrgRename() {
    setNameDraft(activeOrganization?.name ?? "");
  }

  function cancelOrgRename() {
    setNameDraft(null);
  }

  async function handleSaveOrgName() {
    if (!activeOrganization || nameDraft === null) return;
    const name = nameDraft.trim();
    if (!name || name === activeOrganization.name) {
      cancelOrgRename();
      return;
    }

    await runAction("rename-organization", async (current) => {
      await orgActions.update({
        organizationId: activeOrganization.id,
        data: { name },
      });
      // The sidebar's workspace name comes from the shell's own query.
      void refreshWorkspaceOrganizations();
      if (!current()) return;
      cancelOrgRename();
      await loadData();
    });
  }

  const shownPlan = dataScope === scope ? plan : "team";
  const shownActiveOrganization = dataScope === scope ? activeOrganization : null;

  return {
    isPending,
    /** Whether Invite member is offered now: a manager of a loaded active
     *  workspace on the Team plan (the Individual plan has no invitations). */
    canInvite: !!shownActiveOrganization && canManageMembers && shownPlan === "team",
    organizations: dataScope === scope ? organizations : [],
    activeOrganization: dataScope === scope ? activeOrganization : null,
    members: dataScope === scope ? members : [],
    invitations: dataScope === scope ? invitations : [],
    roots: dataScope === scope ? roots : [],
    loading: dataScope !== scope || loading,
    error: dataScope === scope ? error : null,
    busyKey: busyKey ?? switchBusyKey, newOrganizationName, setNewOrganizationName, inviteEmail, setInviteEmail, inviteRole,
    setInviteRole, inviteOpen, setInviteOpen, nameDraft, setNameDraft, plan: dataScope === scope ? plan : "team", transferTarget,
    transferPassword, setTransferPassword, transferError, activeOrganizationId, currentUserId,
    canManageMembers, canCreateOrganizations, isOwner, pendingInvitations: dataScope === scope ? pendingInvitations : [],
    openInvitationCount: dataScope === scope ? openInvitationCount : 0, handleCreateOrganization,
    handleSwitchOrganization, handleInviteMember, handleUpdateRole, handleRemoveMember,
    handleCancelInvitation, handleResendInvitation, openTransferDialog, closeTransferDialog, handleConfirmTransfer,
    openOrgRename, cancelOrgRename, handleSaveOrgName
  };
}

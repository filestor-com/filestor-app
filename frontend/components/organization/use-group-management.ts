import { useEffect, useState } from "react";
import type { Group, GroupAcl, GroupMember } from "@/lib/api";
import { useGroupActions } from "@/lib/hooks";

interface ExpandedState {
  members: GroupMember[];
  acls: GroupAcl[];
  loading: boolean;
}

export function useGroupManagement() {
  const groupActions = useGroupActions();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, ExpandedState | undefined>>({});
  // Per-group inline form state for "add member"; ACL grants use a modal.
  const [memberPicker, setMemberPicker] = useState<Record<string, string>>({});
  const [grantingFor, setGrantingFor] = useState<Group | null>(null);

  useEffect(() => {
    let cancelled = false;
    groupActions
      .list()
      .then((data) => {
        if (cancelled) return;
        setGroups(data);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message ?? "Failed to load groups");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshGroups(): Promise<void> {
    try {
      setGroups(await groupActions.list());
    } catch (err) {
      setError((err as Error).message ?? "Failed to load groups");
    }
  }

  async function refreshDetail(groupId: string): Promise<void> {
    try {
      const [members, acls] = await Promise.all([
        groupActions.listMembers(groupId),
        groupActions.listAcls(groupId),
      ]);
      setExpanded((prev) => ({ ...prev, [groupId]: { members, acls, loading: false } }));
    } catch (err) {
      setError((err as Error).message ?? "Failed to load group details");
    }
  }

  async function toggleExpand(groupId: string): Promise<void> {
    if (expanded[groupId]) {
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[groupId];
        return next;
      });
      return;
    }
    setExpanded((prev) => ({ ...prev, [groupId]: { members: [], acls: [], loading: true } }));
    await refreshDetail(groupId);
  }

  async function runAction(
    actionKey: string,
    action: () => Promise<void>,
    fallbackMessage: string,
    options: { rethrow?: boolean } = {},
  ): Promise<void> {
    setBusy(actionKey);
    setError("");
    try {
      await action();
    } catch (err) {
      setError((err as Error).message ?? fallbackMessage);
      if (options.rethrow) throw err;
    } finally {
      setBusy(null);
    }
  }

  async function handleCreate(): Promise<void> {
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setError("Group name is required.");
      return;
    }
    await runAction("create", async () => {
      await groupActions.create(trimmed);
      setNewGroupName("");
      setCreateOpen(false);
      await refreshGroups();
    }, "Failed to create group");
  }

  async function handleDelete(id: string): Promise<void> {
    await runAction(`delete-${id}`, async () => {
      await groupActions.delete(id);
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await refreshGroups();
    }, "Failed to delete group");
  }

  async function handleAddMember(groupId: string): Promise<void> {
    const userId = memberPicker[groupId];
    if (!userId) {
      setError("Pick a member to add.");
      return;
    }
    await runAction(`add-member-${groupId}`, async () => {
      await groupActions.addMember(groupId, userId);
      setMemberPicker((p) => ({ ...p, [groupId]: "" }));
      await Promise.all([refreshGroups(), refreshDetail(groupId)]);
    }, "Failed to add member");
  }

  async function handleRemoveMember(groupId: string, userId: string): Promise<void> {
    await runAction(`rm-member-${groupId}-${userId}`, async () => {
      await groupActions.removeMember(groupId, userId);
      await Promise.all([refreshGroups(), refreshDetail(groupId)]);
    }, "Failed to remove member");
  }

  async function handleSetAcl(
    groupId: string,
    args: { rootId: string; path: string },
  ): Promise<void> {
    await runAction(`set-acl-${groupId}`, async () => {
      await groupActions.setAcl(groupId, args.rootId, args.path);
      setGrantingFor(null);
      await Promise.all([refreshGroups(), refreshDetail(groupId)]);
    }, "Failed to set ACL", { rethrow: true });
  }

  async function handleRemoveAcl(groupId: string, rootId: string, path: string): Promise<void> {
    await runAction(`rm-acl-${groupId}-${rootId}-${path}`, async () => {
      await groupActions.removeAcl(groupId, rootId, path);
      await Promise.all([refreshGroups(), refreshDetail(groupId)]);
    }, "Failed to remove ACL");
  }

  return {
    groups, loading, error, setError, busy, newGroupName, setNewGroupName, createOpen,
    setCreateOpen, expanded, memberPicker, setMemberPicker, grantingFor, setGrantingFor,
    toggleExpand, handleCreate, handleDelete, handleAddMember, handleRemoveMember, handleSetAcl,
    handleRemoveAcl
  };
}

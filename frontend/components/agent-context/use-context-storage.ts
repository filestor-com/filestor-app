"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBoardRootOptions } from "@/components/board/use-board-directory";
import { ApiError } from "@/lib/api-error";
import { useAgentContextActions, useWorkspaceIdentity } from "@/lib/hooks";

export function agentsHref(id: string) {
  return "/agents?root=" + encodeURIComponent(id);
}

export function useContextStorage() {
  const { userId, organizationId, role } = useWorkspaceIdentity();
  const volumes = useBoardRootOptions();
  const actions = useAgentContextActions();
  const base = ["context-storage", userId, organizationId, role] as const;
  const queryKey = [...base, "personal"];
  const team = useQuery({
    queryKey: [...base, "team"], enabled: !!userId && !!organizationId && volumes.status === "ready", retry: false, staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const result = await actions.team.storage(signal);
      if (result.userId !== userId || result.organizationId !== organizationId) throw new Error("Workspace changed");
      return result;
    },
  });
  const teamInfo = team.isSuccess ? team.data : null;
  const teamDenied = team.error instanceof ApiError && team.error.status === 403;
  const query = useQuery({
    queryKey, enabled: !!userId && !!organizationId && volumes.status === "ready", retry: false, staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const result = await actions.storage(signal);
      if (result.userId !== userId || result.organizationId !== organizationId) throw new Error("Workspace changed");
      return result;
    },
  });
  const status = volumes.status === "error" || (query.isError && (teamDenied || team.isError)) ? "error"
    : volumes.status === "loading" || (!query.isSuccess && !team.isSuccess) ? "loading" : "ready";
  const storage = query.isSuccess ? query.data.storage : null;
  return {
    teamInfo, team, teamDenied, volumeError: volumes.status === "error", personalError: query.isError,
    retryTeam() { if (volumes.status === "error") volumes.retry(); else void team.refetch(); },
    status, storage, role, userId, organizationId, canManage: query.isSuccess && query.data.canManage,
    volumes: volumes.roots.map(volume => ({ ...volume, href: agentsHref(volume.id), attached: storage?.rootId === volume.id, teamAttached: teamInfo?.storage?.rootId === volume.id })),
    retry() { if (volumes.status === "error") volumes.retry(); else { void query.refetch(); if (team.isError) void team.refetch(); } },
  };
}

type Change = ({ rootId: string } | { databaseId: string }) & { team?: boolean };

export function useAgentsDirectory(rootId: string | null) {
  const directory = useContextStorage();
  const { userId, organizationId } = directory;
  const client = useQueryClient();
  const actions = useAgentContextActions();
  const volume = directory.volumes.find(v => v.id === rootId);
  const database = directory.storage;
  const team = directory.teamInfo;
  const shared = team?.storage;
  const canDetachTeam = team?.canManage && shared && volume?.teamAttached &&
    (team.policy?.suspended || team.policy?.mode === "optional");
  const change = useMutation({
    retry: false,
    mutationFn: async (command: Change) => {
      if (!userId || !organizationId) throw new Error("Workspace changed");
      const owner = { userId, organizationId };
      if (command.team) {
        if ("rootId" in command) await actions.team.attach({ ...owner, databaseId: null }, command.rootId);
        else await actions.team.detach({ ...owner, databaseId: command.databaseId }, command.databaseId);
      } else if ("rootId" in command) await actions.attach(owner, command.rootId);
      else await actions.detach(owner, command.databaseId);
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["context-storage", userId, organizationId] }),
        client.invalidateQueries({ queryKey: ["agent-context", userId, organizationId] }),
      ]);
    },
  });
  const conflict = change.error instanceof ApiError && change.error.status === 409;
  return {
    ...directory, volume, pending: change.isPending,
    entries: [
      ...(database && (volume?.attached || rootId === null)
        ? [{ name: "Your Context", href: "/agent-context", type: "Agent Context" as const }] : []),
      ...(shared && (volume?.teamAttached || rootId === null)
        ? [{ name: "Team Context", href: "/agent-context/team", type: "Agent Context" as const }] : []),
    ],
    attachTeam: team?.canManage && !shared && volume?.readMode === "open"
      ? () => change.mutate({ team: true, rootId: volume.id }) : null,
    detachTeam: canDetachTeam ? () => change.mutate({ team: true, databaseId: shared.databaseId }) : null,
    teamError: directory.team.isError && !directory.teamDenied,
    attach: directory.canManage && !database && volume ? () => change.mutate({ rootId: volume.id }) : null,
    detach: directory.canManage && database && volume?.attached ? () => change.mutate({ databaseId: database.databaseId }) : null,
    failure: !change.isError ? null : !conflict ? "Couldn’t update Agent Context storage. Please try again."
      : change.variables && "databaseId" in change.variables ? "Only an empty Agent Context database can be detached."
      : "Agent Context already has a volume.",
  };
}

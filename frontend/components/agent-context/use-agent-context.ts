"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CONTEXT_MAX_PRIORITY, CONTEXT_LIST_BYTES, contextBytes, type TeamContextStorage, type ContextEntry, type ContextInstruction, type ContextOwner } from "@filestor/shared/contracts";
import { useAgentContextActions } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import { useContextStorage } from "./use-context-storage";

type Change =
  | { action: "policy"; mode: "optional" | "required"; revision: string }
  | { action: "create"; input: ContextInstruction }
  | { action: "replace"; original: ContextEntry; input: ContextInstruction }
  | { action: "delete"; original: ContextEntry };

export function useAgentContext(owner: ContextOwner, team?: TeamContextStorage) {
  const client = useQueryClient();
  const storage = useContextStorage();
  const actions = useAgentContextActions();
  const databaseId = team?.storage?.databaseId ?? null;
  const source = team ? "team" : "personal";
  const key = ["agent-context", owner.userId, owner.organizationId, storage.role, source, databaseId] as const;
  const policy = team?.policy;
  const canEdit = !team || (!policy?.suspended && (storage.role === "admin" || storage.role === "owner"));
  const canDelete = canEdit || (policy?.suspended && storage.role === "owner");
  const [review, setReview] = useState<Extract<Change, { action: "policy" }> | null>(null);
  const [editing, setEditing] = useState<ContextEntry | "new" | null>(null);
  const [feedback, setFeedback] = useState("");
  const lock = useRef(false);
  const list = useQuery({
    queryKey: key, retry: false, gcTime: 0, networkMode: "always",
    queryFn: async ({ signal }) => {
      if (team) {
        const result = await actions.team.list(signal);
        if (result.organizationId !== owner.organizationId || result.databaseId !== databaseId) {
          void client.invalidateQueries({ queryKey: ["context-storage", owner.userId, owner.organizationId] });
          throw new Error("Workspace changed");
        }
        return result;
      }
      const result = await actions.list(signal);
      if (result.organizationId !== owner.organizationId || result.userId !== owner.userId) {
        throw new Error("Workspace changed");
      }
      return result;
    },
  });
  const change = useMutation({
    networkMode: "always",
    retry: false, gcTime: 0,
    mutationFn: async (command: Change) => {
      if (team) {
        const expected = { ...owner, databaseId };
        if (command.action === "policy") await actions.team.policy(expected, command.revision, command.mode);
        else if (command.action === "delete") await actions.team.remove(expected, command.original);
        else if (command.action === "create") await actions.team.create(expected, command.input);
        else await actions.team.replace(expected, command.original, command.input);
      } else if (command.action === "delete") await actions.remove(owner, command.original);
      else if (command.action === "create") await actions.create(owner, command.input);
      else if (command.action === "replace") await actions.replace(owner, command.original, command.input);
    },
    onSuccess: (_, command) => {
      setEditing(null);
      setReview(null);
      setFeedback(command.action === "policy" ? "Policy saved." : command.action === "delete" ? "Instruction deleted." : "Instruction saved.");
    },
    onError: (error) => {
      if (team && error instanceof ApiError && error.status === 403) {
        setEditing(null);
        setReview(null);
        setFeedback("Team access changed. Reload the workspace.");
      } else if (error instanceof ApiError && error.status === 409) {
        setEditing(null);
        setReview(null);
        setFeedback(team ? "Team Context changed. Review the latest list." : "This instruction changed or was deleted. Review the latest list.");
      }
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: key, exact: true }),
        ...(team ? [client.invalidateQueries({ queryKey: ["context-storage", owner.userId, owner.organizationId] })] : []),
      ]);
      lock.current = false;
    },
  });

  function submit(command: Change) {
    if (lock.current) return;
    lock.current = true;
    setFeedback("");
    change.mutate(command);
  }

  function edit(target: typeof editing) {
    if (lock.current) return;
    change.reset();
    setFeedback("");
    setEditing(target);
  }

  const attached = list.isSuccess && list.data.attached;
  const volume = attached && storage.volumes.find(v => team ? v.teamAttached : v.attached);
  return {
    crumb: volume ? { name: volume.name, href: volume.href } : { name: "Agents", href: "/agents" },
    canEdit, canDelete, policy, review, canChangePolicy: !!policy && !policy.suspended && storage.role === "owner",
    reviewPolicy() {
      if (policy) setReview({ action: "policy", revision: policy.policyRevision, mode: policy.mode === "optional" ? "required" : "optional" });
    },
    cancelPolicy() { if (!lock.current) setReview(null); },
    confirmPolicy() { if (review) submit(review); },
    remaining(input: ContextInstruction) {
      const rows = list.data?.items ?? [];
      const draft = [...rows.filter(row => !editing || editing === "new" || row.id !== editing.id), input];
      return CONTEXT_LIST_BYTES - contextBytes(draft, source);
    },
    list, editing, edit, pending: change.isPending, feedback,
    failure: change.error instanceof ApiError && change.error.status === 422 ? "Check the priority and shorten the instructions in this list."
      : change.isError && !feedback ? "Couldn’t confirm the change. Check the list before trying again." : null,
    save(input: ContextInstruction) {
      if (!canEdit) return;
      if (editing === "new") submit({ action: "create", input });
      else if (editing) submit({ action: "replace", original: editing, input });
    },
    remove() {
      if (editing && editing !== "new") submit({ action: "delete", original: editing });
    },
    attached,
    entries: (list.data?.items ?? []).map(original => {
      const { type, instruction, priority } = original;
      const move = (next: number) => submit({ action: "replace", original, input: { type, instruction, priority: next } });
      return {
        original,
        raise: priority > 1 ? () => move(priority - 1) : undefined,
        lower: priority < CONTEXT_MAX_PRIORITY ? () => move(priority + 1) : undefined,
      };
    }),
  };
}

export type AgentContextModel = ReturnType<typeof useAgentContext>;

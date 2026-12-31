import type { TeamContextStorage } from "@filestor/shared/contracts";
import type { TeamContextService } from "../../services/team-context.service";
import { toContextEntry } from "./agent-context.presenter";

export function toTeamStorage({ userId, organizationId, canManage, team, suspended }:
  Awaited<ReturnType<TeamContextService["storage"]>>): TeamContextStorage {
  return { userId, organizationId, canManage,
    storage: team && { rootId: team.rootId, databaseId: team.databaseId },
    policy: team && { mode: team.mode, policyRevision: team.policyRevision, suspended } };
}

export function toTeamEntry({ item, name }: Awaited<ReturnType<TeamContextService["save"]>>) {
  return { ...toContextEntry(item), updatedAt: item.updatedAt!, updatedBy: name };
}

export function toTeamList({ organizationId, session, team, items, names }: Awaited<ReturnType<TeamContextService["list"]>>) {
  const base = { organizationId, attached: !!team };
  return session ? { ...base, databaseId: team?.databaseId ?? null,
    items: items.map(item => ({ ...toContextEntry(item), updatedAt: item.updatedAt!, updatedBy: names.get(item.editorId!) ?? null })) }
    : { ...base, items: items.map(toContextEntry) };
}

import { createHash } from "node:crypto";
import { canonicalAbsolutePosixPath } from "@filestor/shared/paths";
import { CONTEXT_TYPES, type ContextSource } from "@filestor/shared/contracts";
import type { AgentContextPort, Reader, SavedInstruction } from "./agent-context.service";
import type { ContextFiles } from "./context-storage";
import { ordered, personalLocation, teamLocation } from "./context-instructions";
import { ContextError, ForbiddenError } from "./errors";
import { parsePlanMetadata } from "./organization-plan.service";

interface Work {
  notesGraph: boolean;
  files: boolean;
  issues: boolean;
  boards: boolean;
  targets: unknown[];
}

export class ContextDeliveryService {
  constructor(private readonly repo: AgentContextPort, private readonly personal: ContextFiles, private readonly team: ContextFiles) {}

  async beforeWork(ctx: Reader, work: Work, acknowledged: string | null) {
    const token = ctx.principal;
    if (token?.kind !== "apiToken" || token.memberId !== ctx.member.id) throw new ForbiddenError();
    const owner = { userId: ctx.user.id, organizationId: ctx.organizationId, memberId: ctx.member.id };
    const team = token.scopes.includes("context:team:read");
    const personal = token.scopes.includes("context:read");
    const notes = work.notesGraph || (work.files && work.targets.some(target => {
      if (typeof target !== "string") return false;
      const path = target.startsWith("agent://") ? canonicalAbsolutePosixPath(target) : target;
      return /\.(md|markdown)$/i.test(path);
    }));
    const types = CONTEXT_TYPES.filter(type => type === "notes" ? notes : work[type]);
    return this.repo.run(owner, false, async c => {
      if (!c || c.role !== ctx.member.role) throw new ForbiddenError();
      if (parsePlanMetadata(c.metadata) === "individual") {
        if (team) throw new ContextError("TEAM_CONTEXT_SUSPENDED", "Team Context is suspended. Replace this token.", 403);
      } else if (c.team?.mode === "required" && !team) {
        throw new ContextError("TEAM_CONTEXT_SCOPE_REQUIRED", "Replace your token with one that can read Team Context.", 403);
      }
      if (!team && !personal) return;
      const items: (SavedInstruction & { source: ContextSource })[] = [];
      function collect(rows: SavedInstruction[], source: ContextSource) {
        for (const item of ordered(rows)) if (types.includes(item.type)) items.push({ ...item, source });
      }
      if (team && c.team) collect(await this.team.read(await teamLocation(c, ctx.organizationId), await c.teamKey()), "team");
      let personalId = null;
      if (personal) {
        const rows = c.storage ? await this.personal.read(await personalLocation(c, c.storage.databaseId, c.storage.rootId), await c.current())
          : (await c.legacy())[0]?.items ?? [];
        personalId = c.storage?.databaseId ?? (rows.length ? "legacy" : "unattached");
        collect(rows, "personal");
      }
      if (!items.length && !(team && acknowledged !== null)) return;
      const material = team
        ? ["team-v1", token.tokenId, owner, c.team?.policyRevision, c.team?.databaseId, personalId, types,
          items.map(i => [i.source, i.id, i.revision])]
        : [token.tokenId, owner, types, items.map(i => [i.id, i.revision])];
      const revision = createHash("sha256").update(JSON.stringify(material)).digest("hex");
      if (acknowledged !== revision) return { revision, items, team };
    });
  }
}

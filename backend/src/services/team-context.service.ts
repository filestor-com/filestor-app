import { contextBytes, type ContextInstruction, type ContextType, type TeamContextExpected, type TeamContextMode } from "@filestor/shared/contracts";
import { hasPermission } from "../permissions";
import { type Actor, type AgentContextPort, current, normalize, type SavedInstruction } from "./agent-context.service";
import { AUDIT_ACTIONS } from "./audit.service";
import { checkSize, ordered, teamLocation } from "./context-instructions";
import type { ContextCatalog, ContextFiles } from "./context-storage";
import { ContextError, DomainError, ForbiddenError } from "./errors";
import { parsePlanMetadata } from "./organization-plan.service";

function changed(): never { throw new DomainError("Team Context changed. Reload before continuing.", 409); }
const suspended = (catalog: ContextCatalog) => parsePlanMetadata(catalog.metadata) === "individual";
const manager = (role: string) => hasPermission(role, { roots: ["manage"] });

export class TeamContextService {
  constructor(private readonly repo: AgentContextPort, private readonly files: ContextFiles) {}

  private run<T>(ctx: Actor, expected: TeamContextExpected | null, cleanup: boolean,
    work: (catalog: ContextCatalog) => Promise<T>) {
    const actor = ctx.principal;
    if (!actor || (actor.kind === "session" ? actor.impersonated : expected !== null ||
      actor.memberId !== ctx.member.id || !actor.scopes.includes("context:team:read"))) throw new ForbiddenError();
    const identity = { organizationId: ctx.organizationId, userId: ctx.user.id, memberId: ctx.member.id };
    if (expected && (expected.organizationId !== identity.organizationId || expected.userId !== identity.userId)) throw new ForbiddenError();
    return this.repo.run(identity, !!expected, async catalog => {
      if (!catalog || catalog.role !== ctx.member.role || (expected && !manager(catalog.role))) throw new ForbiddenError();
      if (suspended(catalog) && !(cleanup && catalog.role === "owner" && actor.kind === "session" && catalog.team)) {
        throw new ContextError("TEAM_CONTEXT_SUSPENDED", "Team Context requires a Team workspace.", 403);
      }
      if (expected && expected.databaseId !== (catalog.team?.databaseId ?? null)) changed();
      if (catalog.team) await teamLocation(catalog, ctx.organizationId);
      return work(catalog);
    });
  }

  private info(ctx: Actor, catalog: ContextCatalog) {
    const team = catalog.team;
    return { organizationId: ctx.organizationId, userId: ctx.user.id, team, suspended: suspended(catalog), canManage: manager(catalog.role) };
  }

  storage(ctx: Actor) {
    if (ctx.principal?.kind !== "session") throw new ForbiddenError();
    return this.run(ctx, null, true, async c => this.info(ctx, c));
  }

  async attach(ctx: Actor, expected: TeamContextExpected, rootId: string) {
    const id = await this.run(ctx, expected, false, async c => {
      if (c.team) changed();
      const root = await c.loadRoot(rootId);
      if (!root || root.provider !== "r2" || root.readMode !== "open") throw new ForbiddenError();
      const databaseId = await c.attachTeam(rootId);
      await this.files.create({ root, databaseId, teamOrganizationId: ctx.organizationId }, []);
      return databaseId;
    });
    void ctx.audit({ action: AUDIT_ACTIONS.TeamContextAttach, targetType: "team_context", targetId: id });
  }

  async detach(ctx: Actor, expected: TeamContextExpected, id: string) {
    const location = await this.run(ctx, expected, true, async c => {
      if (!c.team || id !== c.team.databaseId || (!suspended(c) && c.team.mode === "required") || await c.teamKey()) changed();
      const location = await teamLocation(c, ctx.organizationId);
      await c.detachTeam();
      return location;
    });
    await this.files.destroy(location).catch(() => console.warn("Could not remove empty team snapshot", id));
    void ctx.audit({ action: AUDIT_ACTIONS.TeamContextDetach, targetType: "team_context", targetId: id });
  }

  async policy(ctx: Actor, expected: TeamContextExpected, revision: string, mode: TeamContextMode) {
    const result = await this.run(ctx, expected, false, async c => {
      if (c.role !== "owner") throw new ForbiddenError();
      if (!c.team || revision !== c.team.policyRevision) changed();
      const policyRevision = await c.changePolicy(mode);
      return this.info(ctx, { ...c, team: { ...c.team, mode, policyRevision } });
    });
    void ctx.audit({ action: AUDIT_ACTIONS.TeamContextPolicy, targetType: "team_context", targetId: expected.databaseId! });
    return result;
  }

  list(ctx: Actor, type?: ContextType) {
    return this.run(ctx, null, true, async c => {
      const session = ctx.principal?.kind === "session";
      const items = c.team ? ordered(await this.files.read(await teamLocation(c, ctx.organizationId), await c.teamKey()))
        .filter(item => !type || item.type === type) : [];
      const names = session ? await c.editors(items.map(i => i.editorId!)) : new Map<string, string>();
      return { organizationId: ctx.organizationId, team: c.team, session, items, names };
    });
  }

  private async change(ctx: Actor, expected: TeamContextExpected, edit: (items: SavedInstruction[]) => void, cleanup = false) {
    return this.run(ctx, expected, cleanup, async c => {
      if (!c.team) changed();
      const location = await teamLocation(c, ctx.organizationId);
      const key = await c.teamKey();
      const items = await this.files.read(location, key);
      const before = contextBytes(items, "team");
      edit(items);
      checkSize("team", before, items);
      await c.saveTeam(await this.files.publish(location, key ? [key.recordId] : [], items));
      return cleanup ? null : (await c.editors([ctx.member.id])).get(ctx.member.id) ?? null;
    });
  }

  async save(ctx: Actor, expected: TeamContextExpected, input: ContextInstruction, update?: { id: string; revision: string }) {
    const item = { ...normalize(input), id: update?.id ?? crypto.randomUUID(), revision: crypto.randomUUID(),
      editorId: ctx.member.id, updatedAt: new Date().toISOString() };
    const name = await this.change(ctx, expected, items => {
      if (update) items[current(items, update.id, update.revision)] = item;
      else items.push(item);
    });
    void ctx.audit({ action: update ? AUDIT_ACTIONS.TeamContextUpdate : AUDIT_ACTIONS.TeamContextCreate, targetType: "team_context", targetId: item.id });
    return { item, name };
  }

  async remove(ctx: Actor, expected: TeamContextExpected, id: string, revision: string) {
    await this.change(ctx, expected, items => items.splice(current(items, id, revision), 1), true);
    void ctx.audit({ action: AUDIT_ACTIONS.TeamContextDelete, targetType: "team_context", targetId: id });
  }
}

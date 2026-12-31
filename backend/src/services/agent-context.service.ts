import { checkSize } from "./context-instructions";
import { hasPermission } from "../permissions";
import type { Root } from "../types";
import { supportsWorkspaceDatabase } from "./board.service";
import type { ContextCatalog, ContextFiles } from "./context-storage";
import type { RootService } from "./root.service";
import { contextBytes, CONTEXT_MAX_LENGTH, CONTEXT_MAX_PRIORITY, CONTEXT_TYPES, type ContextInstruction, type ContextOwner, type ContextType } from "@filestor/shared/contracts";
import { AUDIT_ACTIONS } from "./audit.service";
import { DomainError, ForbiddenError, ValidationError } from "./errors";
import type { RequestContext } from "./request-context";

export type Actor = RequestContext & { member: { id: string } };
export type Reader = Omit<Actor, "audit">;
export interface ContextBinding extends ContextOwner { memberId: string }
export interface SavedInstruction extends ContextInstruction { id: string; revision: string; updatedAt?: string; editorId?: string }

export interface AgentContextPort {
  run<T>(owner: ContextBinding, write: boolean, work: (catalog: ContextCatalog | null) => Promise<T>): Promise<T>;
}

function binding(ctx: Reader): ContextBinding {
  const actor = ctx.principal;
  if (!actor || (actor.kind === "session" ? actor.impersonated
    : actor.memberId !== ctx.member.id || !actor.scopes.includes("context:read"))) throw new ForbiddenError();
  return { userId: ctx.user.id, organizationId: ctx.organizationId, memberId: ctx.member.id };
}

function writer(ctx: Actor, expected: ContextOwner) {
  const owner = binding(ctx);
  if (ctx.principal?.kind !== "session" || expected.userId !== owner.userId || expected.organizationId !== owner.organizationId) {
    throw new ForbiddenError();
  }
  return owner;
}

export function normalize({ type, priority, instruction }: ContextInstruction): ContextInstruction {
  const text = instruction.trim();
  if (!text || text.length > CONTEXT_MAX_LENGTH || text.includes("\0") || !CONTEXT_TYPES.includes(type)
    || !Number.isInteger(priority) || priority < 1 || priority > CONTEXT_MAX_PRIORITY) {
    throw new ValidationError("Invalid agent instruction");
  }
  return { type, priority, instruction: text };
}

export class AgentContextService {
  constructor(
    private readonly repo: AgentContextPort,
    private readonly files: ContextFiles,
    private readonly roots: Pick<RootService, "listVisibleRoots">,
  ) {}

  private async access<T>(ctx: Reader, owner: ContextBinding, write: boolean,
    work: (catalog: ContextCatalog, root: (id: string) => Root) => Promise<T>) {
    const visible = await this.roots.listVisibleRoots(ctx);
    return this.repo.run(owner, write, async catalog => {
      if (!catalog || catalog.role !== ctx.member.role) throw new ForbiddenError();
      return work(catalog, id => {
        const root = visible.find(candidate => candidate.id === id);
        if (!root || !supportsWorkspaceDatabase(root.provider)) throw new ForbiddenError();
        return root;
      });
    });
  }

  async storage(ctx: Actor) {
    const owner = binding(ctx);
    if (ctx.principal?.kind !== "session") throw new ForbiddenError();
    return this.access(ctx, owner, false, async ({ storage, role }, root) => {
      if (storage) root(storage.rootId);
      return { owner, storage, canManage: hasPermission(role, { roots: ["manage"] }) };
    });
  }

  async attach(ctx: Actor, expected: ContextOwner, rootId: string) {
    const owner = writer(ctx, expected);
    const id = await this.access(ctx, owner, true, async (catalog, root) => {
      if (!hasPermission(catalog.role, { roots: ["manage"] })) throw new ForbiddenError();
      if (catalog.storage) throw new DomainError("Agent Context already has storage", 409);
      const volume = root(rootId);
      const databaseId = await catalog.attach(rootId);
      const lists = await catalog.legacy();
      const keys = await this.files.create({ root: volume, databaseId }, lists);
      for (const [index, list] of lists.entries()) await catalog.save(list.owner, keys[index]!);
      await catalog.retireLegacy();
      return databaseId;
    });
    void ctx.audit({ action: AUDIT_ACTIONS.AgentContextAttach, targetType: "agent_context", targetId: id });
  }

  async detach(ctx: Actor, expected: ContextOwner, databaseId: string) {
    const owner = writer(ctx, expected);
    const location = await this.access(ctx, owner, true, async (catalog, root) => {
      if (!hasPermission(catalog.role, { roots: ["manage"] })) throw new ForbiddenError();
      if (catalog.storage?.databaseId !== databaseId) throw new DomainError("Agent Context storage changed", 409);
      if ((await catalog.recordIds()).length) throw new DomainError("Only an empty Agent Context database can be detached", 409);
      const volume = root(catalog.storage.rootId);
      await catalog.detach();
      return { root: volume, databaseId };
    });
    // Never leave a committed pointer to a deleted snapshot. The detached
    // UUID is never reused and no live keys remain.
    await this.files.destroy(location).catch(() => console.warn("Could not remove empty Agent Context snapshot", databaseId));
    void ctx.audit({ action: AUDIT_ACTIONS.AgentContextDetach, targetType: "agent_context", targetId: databaseId });
  }

  async list(ctx: Reader, type?: ContextType) {
    const owner = binding(ctx);
    return this.access(ctx, owner, false, async (catalog, root) => {
      const { storage } = catalog;
      const all = storage
        ? await this.files.read({ root: root(storage.rootId), databaseId: storage.databaseId }, await catalog.current())
        : (await catalog.legacy())[0]?.items ?? [];
      const items = all.filter(item => !type || item.type === type)
        .sort((a, b) => CONTEXT_TYPES.indexOf(a.type) - CONTEXT_TYPES.indexOf(b.type) || a.priority - b.priority);
      return { owner, items, attached: !!storage };
    });
  }

  private async change(ctx: Actor, owner: ContextBinding, edit: (items: SavedInstruction[]) => void) {
    await this.access(ctx, owner, true, async (catalog, root) => {
      if (!catalog.storage) throw new DomainError("Choose storage for Agent Context first", 409);
      const location = { root: root(catalog.storage.rootId), databaseId: catalog.storage.databaseId };
      const items = await this.files.read(location, await catalog.current());
      const before = contextBytes(items, "personal");
      edit(items);
      checkSize("personal", before, items);
      const key = await this.files.publish(location, await catalog.recordIds(), items);
      await catalog.save(owner, key);
    });
  }

  async create(ctx: Actor, expected: ContextOwner, input: ContextInstruction) {
    const owner = writer(ctx, expected);
    const entry = { ...normalize(input), id: crypto.randomUUID(), revision: crypto.randomUUID() };
    await this.change(ctx, owner, items => items.push(entry));
    void ctx.audit({ action: AUDIT_ACTIONS.AgentContextCreate, targetType: "agent_context", targetId: entry.id });
    return entry;
  }

  async replace(ctx: Actor, expected: ContextOwner, id: string, revision: string, input: ContextInstruction) {
    const owner = writer(ctx, expected);
    const entry = { ...normalize(input), id, revision: crypto.randomUUID() };
    await this.change(ctx, owner, items => { items[current(items, id, revision)] = entry; });
    void ctx.audit({ action: AUDIT_ACTIONS.AgentContextUpdate, targetType: "agent_context", targetId: id });
    return entry;
  }

  async remove(ctx: Actor, expected: ContextOwner, id: string, revision: string) {
    await this.change(ctx, writer(ctx, expected), items => items.splice(current(items, id, revision), 1));
    void ctx.audit({ action: AUDIT_ACTIONS.AgentContextDelete, targetType: "agent_context", targetId: id });
  }
}

export function current(items: SavedInstruction[], id: string, revision: string) {
  const index = items.findIndex(item => item.id === id && item.revision === revision);
  if (index < 0) throw new DomainError("Instruction changed or removed", 409);
  return index;
}

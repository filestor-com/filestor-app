import { BOARD_ROLE_POLICY } from "./board-access.service";
import { AUDIT_ACTIONS, principalAuditMetadata } from "./audit.service";
import { BoardError } from "./board-errors";
import { planStatesEdit, validateStatesEdit, type ReplaceStatesInput } from "./board-state-edit";
import { IssueError } from "./issue-errors";
import type { RequestContext } from "./request-context";
import { recordTicketActivity } from "./ticket-activity";
import type { TicketFileService } from "./ticket-file.service";
import type { TicketCommand } from "./ticket-ports";

export class TicketLayoutService {
  constructor(private readonly files: TicketFileService, private readonly now: () => Date = () => new Date()) {}

  get(ctx: RequestContext, databaseId: string) {
    return this.files.read(ctx, databaseId, async ({ layout, tickets }, access) => {
      const counts = layout.counts();
      const members = access.capabilities.write ? await this.files.members.members(ctx.organizationId, BOARD_ROLE_POLICY) : [];
      return {
        assignable: [...members].filter(([, member]) => member.writeCapable),
        revision: layout.revision(), defaultStateIds: layout.defaults(),
        states: tickets.states().map((state) => ({ ...state, ...(counts.get(state.id) ?? { active: 0, archived: 0 }) })),
      };
    });
  }

  async replace(command: TicketCommand, input: ReplaceStatesInput & { defaultStateIds?: string[] }) {
    const { ctx, databaseId, request } = command;
    const action = AUDIT_ACTIONS.IssueDatabaseStates;
    try {
      const edit = validateStatesEdit(input);
      const result = await this.files.write(command, action, input, async (tx) => {
        const revision = tx.layout.revision();
        if (revision !== edit.expectedRev) throw new IssueError("ISSUE_LAYOUT_CHANGED", { rev: String(revision) });
        const current = tx.tickets.states().map((row, position) => ({ ...row, position }));
        const plan = planStatesEdit(current, edit, () => crypto.randomUUID());
        if (input.defaultStateIds?.some((id) => !plan.states.some((state) => state.id === id))) throw new IssueError("TICKET_STATE_NOT_FOUND");
        tx.layout.arrange(plan.states);
        let moved = 0;
        const at = this.now();
        for (const removal of plan.removals) {
          const ids = tx.layout.move(removal.id, removal.moveTo, at.toISOString());
          moved += ids.length;
          for (const id of ids) await recordTicketActivity(tx, command, id, action, ["stateId"], at.toISOString(), false);
        }
        tx.layout.finish(plan.removals.map((state) => state.id), input.defaultStateIds);
        await tx.audit.insert({
          id: crypto.randomUUID(), createdAt: at, organizationId: ctx.organizationId, actorUserId: ctx.user.id,
          actorRole: ctx.member.role, action, targetType: "issue_database", targetId: databaseId,
          metadata: principalAuditMetadata(ctx, { added: plan.added, renamed: plan.renamed, removed: plan.removals.length, moved }),
          ipAddress: request.ipAddress, userAgent: request.userAgent,
        });
        return { databaseId };
      }, "manage");
      return { layout: await this.get(ctx, databaseId), replayed: result.replayed };
    } catch (error) {
      if (error instanceof BoardError) {
        if (error.code === "BOARD_STATE_CATEGORY_EMPTY") throw new IssueError("ISSUE_STATE_CATEGORY_EMPTY");
        if (error.code === "BOARD_LIMIT" || error.code === "BOARD_INVALID_INPUT") throw new IssueError("TICKET_INPUT");
      }
      throw error;
    }
  }
}

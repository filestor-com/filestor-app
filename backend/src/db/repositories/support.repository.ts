import { and, asc, count, desc, eq, getTableColumns, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Audience, SupportRepository, Thread } from "../../services/support.service";
import { user } from "../auth-schema";
import type { DbExecutor } from "../executor";
import { supportTicket as tickets, supportReply as replies, supportFile as files } from "../support-schema";

const { guestDigest, ownerId, ...detail } = getTableColumns(tickets);
const { message, ...summary } = detail;
const owned = (id: string | null) => id === null ? undefined : eq(ownerId, id);

function matching(number: number, audience: Audience) {
  return and(eq(tickets.number, number), "ownerId" in audience ? owned(audience.ownerId) : and(
    isNull(ownerId), eq(guestDigest, audience.digest), eq(tickets.email, audience.email),
    or(inArray(tickets.status, audience.active), gt(tickets.updatedAt, audience.cutoff)),
  ));
}

async function thread(db: DbExecutor, number: number, audience: Audience, lock: boolean): Promise<Thread | null> {
  const query = db.select({ ...detail, guest: sql<boolean>`${ownerId} is null` }).from(tickets).where(matching(number, audience));
  const [ticket] = await (lock ? query.for("update") : query.for("share"));
  if (!ticket) return null;
  return {
    ticket,
    replies: await db.select({
      id: replies.id, fromSupport: replies.fromSupport, message: replies.message, createdAt: replies.createdAt,
      ...(audience.includeStaffAuthor && !lock
        ? { staffAuthor: { name: user.name, email: user.email } } : {}),
    }).from(replies).leftJoin(user, eq(user.id, replies.staffAuthorId))
      .where(eq(replies.ticket, number)).orderBy(asc(replies.createdAt), asc(replies.id))
      .then(rows => rows.map(row => ({ ...row, staffAuthor: row.staffAuthor ?? undefined }))),
    files: await db.select({ id: files.id, name: files.name, size: files.size, replyId: files.replyId })
      .from(files).where(eq(files.ticket, number)),
  };
}

export class DrizzleSupportRepository implements SupportRepository {
  constructor(private readonly db: DbExecutor) {}

  create(...[input, uploads]: Parameters<SupportRepository["create"]>) {
    return this.db.transaction(async tx => {
      const [{ number }] = await tx.insert(tickets).values(input).returning({ number: tickets.number });
      if (uploads.length) await tx.insert(files).values(uploads.map(file => ({ ...file, ticket: number })));
      return number;
    });
  }

  async list(...[owner, statuses, search, skip, take]: Parameters<SupportRepository["list"]>) {
    const where = and(owned(owner), search ? or(
      sql`strpos(lower(${tickets.name}), lower(${search})) > 0`,
      sql`strpos(lower(${tickets.email}), lower(${search})) > 0`,
      sql`strpos(lower(${tickets.subject}), lower(${search})) > 0`,
      sql`${tickets.number}::text = ${search.replace(/^#/, "")}`,
    ) : undefined);
    const [rows, counts] = await Promise.all([
      this.db.select({
        ...summary,
        attachmentCount: sql<number>`(select count(*)::int from ${files} where ${files.ticket} = ${tickets.number} and ${files.replyId} is null)`,
      }).from(tickets).where(and(where, inArray(tickets.status, statuses)))
        .orderBy(desc(tickets.createdAt), desc(tickets.number)).offset(skip).limit(take),
      this.db.select({ status: tickets.status, total: count() }).from(tickets).where(where).groupBy(tickets.status),
    ]);
    return { rows, counts };
  }

  thread(number: number, audience: Audience) {
    return this.db.transaction(tx => thread(tx, number, audience, false));
  }

  async download(number: number, audience: Audience, id: string) {
    const [row] = await this.db.select(getTableColumns(files)).from(files)
      .innerJoin(tickets, eq(files.ticket, tickets.number)).where(and(matching(number, audience), eq(files.id, id)));
    return row ?? null;
  }

  update(...[number, audience, decide]: Parameters<SupportRepository["update"]>) {
    return this.db.transaction(async tx => {
      const current = await thread(tx, number, audience, true);
      if (!current) return false;
      const change = decide(current);
      if (!change.edit && !change.status && !change.reply) return true;
      const now = new Date();
      await tx.update(tickets).set({ ...change.edit, status: change.status, updatedAt: now }).where(eq(tickets.number, number));
      if (change.reply) await tx.insert(replies).values({ ...change.reply, createdAt: now, ticket: number });
      if (change.files?.length) await tx.insert(files).values(change.files.map(file => ({
        ...file, ticket: number, replyId: change.reply?.id,
      })));
      return true;
    });
  }
}

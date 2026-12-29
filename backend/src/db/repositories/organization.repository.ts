import { and, asc, desc, count, eq, ne, lt, lte, gt, gte, inArray, notInArray, like, sql } from "drizzle-orm";
import {
  invitation as invitationTable,
  member as memberTable,
  organization as organizationTable,
  user as userTable,
} from "../auth-schema";
import type { DbExecutor } from "../executor";
import { deleteMembersOrdered, runOrderedMembershipDeletion } from "./membership-deletion.repository";
import type {
  OrgBillingRow,
  OrganizationRepositoryPort,
  UserOrgBilling,
} from "../../services/share-ports";
import type { BillingAssociationWriter, SubscriptionObservation, BillingHandoffRegistration, BillingHandoffObservation, PaidSignupBillingAssociation } from "../../services/billing-ports";

import type { ActorMembershipLookup, ActorMembershipRecord, PrincipalReadRepositoryPort, PrincipalUserRecord } from "../../services/principal-read-ports";
import type { OrganizationReadRepositoryPort, OrganizationSummaryRecord, OrganizationMemberRecord, OrganizationMemberQuery, OrganizationMembersPage } from "../../services/organization-read-ports";

/** MED-489 §3.2: run one billing-association row write with its ledger label
 *  in the transaction-local `filestor.billing_writer`, which migration 0053's
 *  capture trigger records. Its own transaction, or a savepoint inside the
 *  caller's: a failed write rolls the label back with it, and a successful
 *  one clears it so a later write in the same transaction is never
 *  mislabeled. */
async function withBillingWriter<T>(db: DbExecutor, writer: BillingAssociationWriter | undefined,
  write: (tx: DbExecutor) => Promise<T>): Promise<T> {
  // No label (test fixtures only): the trigger records `unlabeled`.
  if (writer === undefined) return write(db);
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT set_config('filestor.billing_writer', ${writer}, true)`);
    const result = await write(tx);
    await tx.execute(sql`SELECT set_config('filestor.billing_writer', '', true)`);
    return result;
  });
}

/** Drizzle implementation of OrganizationRepositoryPort — member reads
 *  (slice 5) plus the org-row/`stripe_*`/seat/ownership surface added
 *  in slice 9 and the provisioning org/member writes. Every method is
 *  executor-bound so tx-scoped instances (OrgUnitOfWork,
 *  ProvisioningUnitOfWork) run the same SQL inside a transaction. */
export class DrizzleOrganizationRepository implements OrganizationRepositoryPort, PrincipalReadRepositoryPort, OrganizationReadRepositoryPort {
  constructor(private db: DbExecutor) {}

  async readPrincipalUser(userId: string): Promise<PrincipalUserRecord | null> {
    const [row] = await this.db.select({ id: userTable.id, name: userTable.name,
      banned: userTable.banned, banExpires: userTable.banExpires,
    }).from(userTable).where(eq(userTable.id, userId)).limit(1);
    return row ?? null;
  }

  async readActorMembership(input: ActorMembershipLookup): Promise<ActorMembershipRecord | null> {
    const [row] = await this.db.select({
      id: memberTable.id, organizationId: memberTable.organizationId, userId: memberTable.userId,
      role: memberTable.role, createdAt: memberTable.createdAt,
      user: { id: userTable.id, name: userTable.name, email: userTable.email, image: userTable.image },
      userState: { banned: userTable.banned, banExpires: userTable.banExpires },
    }).from(memberTable)
      .innerJoin(userTable, eq(userTable.id, memberTable.userId))
      .innerJoin(organizationTable, eq(organizationTable.id, memberTable.organizationId))
      .where(and(eq(memberTable.userId, input.userId), eq(memberTable.organizationId, input.organizationId),
        input.memberId === undefined ? undefined : eq(memberTable.id, input.memberId)))
      .orderBy(memberTable.id).limit(1);
    return row ?? null;
  }

  async readOrganizationSummary(organizationId: string): Promise<OrganizationSummaryRecord | null> {
    const [row] = await this.db.select({
      id: organizationTable.id, name: organizationTable.name, slug: organizationTable.slug,
      logo: organizationTable.logo, createdAt: organizationTable.createdAt, metadata: organizationTable.metadata,
    }).from(organizationTable).where(eq(organizationTable.id, organizationId)).limit(1);
    return row ?? null;
  }

  async readMemberByUser(input: { organizationId: string; userId: string }): Promise<OrganizationMemberRecord | null> {
    const [row] = await this.db.select({
      id: memberTable.id, organizationId: memberTable.organizationId, userId: memberTable.userId,
      role: memberTable.role, createdAt: memberTable.createdAt,
      user: { id: userTable.id, name: userTable.name, email: userTable.email, image: userTable.image },
    }).from(memberTable).innerJoin(userTable, eq(userTable.id, memberTable.userId))
      .where(and(eq(memberTable.organizationId, input.organizationId), eq(memberTable.userId, input.userId)))
      .orderBy(memberTable.id).limit(1);
    return row ?? null;
  }

  async listMembersPage({ organizationId, query }: { organizationId: string; query: OrganizationMemberQuery }): Promise<OrganizationMembersPage> {
    const columns = { id: memberTable.id, organizationId: memberTable.organizationId,
      userId: memberTable.userId, role: memberTable.role, createdAt: memberTable.createdAt };
    const filter = query.filter;
    let condition;
    if (filter) {
      const column = columns[filter.field];
      // PostgreSQL LIKE patterns intentionally retain source %, _ and
      // backslash semantics. Every value remains a bound parameter.
      switch (filter.operator) {
        case 'eq': condition = eq(column, filter.value); break;
        case 'ne': condition = ne(column, filter.value); break;
        case 'lt': condition = lt(column, filter.value); break;
        case 'lte': condition = lte(column, filter.value); break;
        case 'gt': condition = gt(column, filter.value); break;
        case 'gte': condition = gte(column, filter.value); break;
        case 'in': condition = inArray(column, [...filter.value]); break;
        case 'not_in': condition = notInArray(column, [...filter.value]); break;
        case 'contains': condition = like(column, `%${filter.value}%`); break;
        case 'starts_with': condition = like(column, `${filter.value}%`); break;
        case 'ends_with': condition = like(column, `%${filter.value}`); break;
      }
    }
    const filtered = this.db.$with('filtered_members').as(this.db.select({
      id: memberTable.id, organizationId: memberTable.organizationId, userId: memberTable.userId,
      role: memberTable.role, createdAt: memberTable.createdAt,
      name: userTable.name, email: userTable.email, image: userTable.image,
    }).from(memberTable).innerJoin(userTable, eq(userTable.id, memberTable.userId))
      .where(and(eq(memberTable.organizationId, organizationId), condition)));
    const total = this.db.$with('member_count').as(this.db.select({ total: count().as('total') }).from(filtered));
    const direction = query.sortDirection === 'asc' ? asc : desc;
    const page = this.db.$with('member_page').as(this.db.select().from(filtered)
      .orderBy(direction(filtered[query.sortBy]), ...(query.sortBy === 'id' ? [] : [asc(filtered.id)]))
      .limit(query.limit).offset(query.offset));
    const rows = await this.db.with(filtered, total, page).select({ total: total.total,
      member: { id: page.id, organizationId: page.organizationId, userId: page.userId,
        role: page.role, createdAt: page.createdAt, name: page.name, email: page.email, image: page.image },
    }).from(total).leftJoin(page, sql`true`)
      // SQL does not guarantee a CTE's order in an outer join result.
      .orderBy(direction(page[query.sortBy]), ...(query.sortBy === 'id' ? [] : [asc(page.id)]));
    return { total: rows[0]?.total ?? 0,
      members: rows.flatMap(({ member: row }) => row === null ? [] : [{
        id: row.id, organizationId: row.organizationId, userId: row.userId,
        role: row.role, createdAt: row.createdAt,
        user: { id: row.userId, name: row.name, email: row.email, image: row.image },
      }]) };
  }

  async memberRole(organizationId: string, userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ role: memberTable.role })
      .from(memberTable)
      .where(and(
        eq(memberTable.organizationId, organizationId),
        eq(memberTable.userId, userId),
      ))
      .limit(1);
    return row?.role ?? null;
  }

  async countMembers(organizationId: string): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(memberTable)
      .where(eq(memberTable.organizationId, organizationId));
    return row?.value ?? 0;
  }

  async listMemberships(
    userId: string,
    organizationId?: string,
  ): Promise<Array<{ organizationId: string; role: string }>> {
    return this.db
      .select({ organizationId: memberTable.organizationId, role: memberTable.role })
      .from(memberTable)
      .where(
        organizationId
          ? and(eq(memberTable.userId, userId), eq(memberTable.organizationId, organizationId))
          : eq(memberTable.userId, userId),
      );
  }

  async countOrganizations(): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(organizationTable);
    return row?.value ?? 0;
  }

  async orgName(organizationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ name: organizationTable.name })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1);
    return row?.name ?? null;
  }

  // --- slice 9: org-row reads ---

  async metadata(organizationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ metadata: organizationTable.metadata })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1);
    return row?.metadata ?? null;
  }

  async billingRow(organizationId: string): Promise<OrgBillingRow | null> {
    const [row] = await this.db
      .select({
        stripeCustomerId: organizationTable.stripeCustomerId,
        stripeSubscriptionId: organizationTable.stripeSubscriptionId,
        subscriptionStatus: organizationTable.subscriptionStatus,
        currentPeriodEnd: organizationTable.currentPeriodEnd,
        metadata: organizationTable.metadata,
      })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1);
    return row ?? null;
  }

  /** `billingRow` FOR UPDATE — call inside a transaction (`orgTx`). A member
   *  INSERT's foreign-key check takes KEY SHARE on this row and waits until
   *  commit, so the member count stays stable through a plan change (FIX-6). */
  async lockBillingRow(organizationId: string): Promise<OrgBillingRow | null> {
    const [row] = await this.db
      .select({
        stripeCustomerId: organizationTable.stripeCustomerId,
        stripeSubscriptionId: organizationTable.stripeSubscriptionId,
        subscriptionStatus: organizationTable.subscriptionStatus,
        currentPeriodEnd: organizationTable.currentPeriodEnd,
        metadata: organizationTable.metadata,
      })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .for("update");
    return row ?? null;
  }

  async listUserOrgsBilling(userId: string): Promise<UserOrgBilling[]> {
    return this.db
      .select({
        stripeCustomerId: organizationTable.stripeCustomerId,
        subscriptionStatus: organizationTable.subscriptionStatus,
      })
      .from(organizationTable)
      .innerJoin(memberTable, eq(memberTable.organizationId, organizationTable.id))
      .where(eq(memberTable.userId, userId));
  }

  async findByStripeCustomerId(
    stripeCustomerId: string,
  ): Promise<{ id: string } | null> {
    const [row] = await this.db
      .select({ id: organizationTable.id })
      .from(organizationTable)
      .where(eq(organizationTable.stripeCustomerId, stripeCustomerId))
      .limit(1);
    return row ?? null;
  }

  async registerBillingHandoff(input: BillingHandoffRegistration): Promise<void> {
    await this.db.execute(sql`INSERT INTO organization_billing_handoff (id, organization_id, customer_id) VALUES (${input.id}, ${input.organizationId}, ${input.customerId})`);
  }

  async openBillingHandoff(id: string, sessionId: string): Promise<void> {
    // Provider resolution can precede the creating request's response.
    const result = await this.db.execute(sql`UPDATE organization_billing_handoff SET checkout_session_id=${sessionId}, state='open', updated_at=now()
      WHERE id=${id} AND state='pending' AND (checkout_session_id IS NULL OR checkout_session_id=${sessionId}) RETURNING id`);
    if (result.rows.length) return;
    const existing = await this.db.execute<{ checkout_session_id: string | null; state: string }>(sql`SELECT checkout_session_id, state FROM organization_billing_handoff WHERE id=${id}`);
    if (!existing.rows[0] || existing.rows[0].checkout_session_id !== sessionId || !['open','completed','expired'].includes(existing.rows[0].state)) {
      throw new Error('Billing handoff response does not match registered state');
    }
  }

  async failBillingHandoff(id: string): Promise<void> {
    await this.db.execute(sql`UPDATE organization_billing_handoff SET state='failed', updated_at=now() WHERE id=${id} AND state='pending'`);
  }

  async observeBillingHandoff(input: BillingHandoffObservation): Promise<void> {
    await this.db.transaction(async tx => {
      const org = await tx.select({ id: organizationTable.id }).from(organizationTable).where(eq(organizationTable.id, input.organizationId)).for('key share');
      if (!org.length) throw new Error('Billing handoff organization is unavailable');
      const result = await tx.execute<{ customer_id: string; checkout_session_id: string | null; subscription_id: string | null; state: string }>(sql`
        SELECT customer_id, checkout_session_id, subscription_id, state FROM organization_billing_handoff
        WHERE id=${input.id} AND organization_id=${input.organizationId} FOR UPDATE`);
      const row = result.rows[0];
      if (!row || row.customer_id !== input.customerId || (row.checkout_session_id !== null && row.checkout_session_id !== input.sessionId)
        || (row.subscription_id !== null && row.subscription_id !== input.subscriptionId && input.state === 'completed')) throw new Error('Billing handoff observation does not match registered identity');
      if (input.state === 'completed') {
        if (!input.subscriptionId) throw new Error('Billing handoff completion is missing its subscription');
        await tx.execute(sql`INSERT INTO organization_billing_association (organization_id,kind,provider_id,customer_id,status,writer,via)
          VALUES (${input.organizationId},'subscription',${input.subscriptionId},${input.customerId},NULL,'webhook.checkout','handoff')
          ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING`);
        await tx.execute(sql`UPDATE organization_billing_handoff SET state='completed', checkout_session_id=${input.sessionId}, subscription_id=${input.subscriptionId}, updated_at=now() WHERE id=${input.id}`);
      } else if (row.state === 'pending' || row.state === 'open') {
        await tx.execute(sql`UPDATE organization_billing_handoff SET state='expired', checkout_session_id=${input.sessionId}, updated_at=now() WHERE id=${input.id}`);
      }
    });
  }

  async recordPaidSignupAssociation(organizationId: string, input: PaidSignupBillingAssociation): Promise<void> {
    await this.db.transaction(async tx => {
      const org = await tx.select({ id: organizationTable.id }).from(organizationTable).where(eq(organizationTable.id, organizationId)).for('key share');
      if (!org.length) throw new Error('Paid signup organization is unavailable');
      await tx.execute(sql`INSERT INTO organization_billing_association (organization_id,kind,provider_id,writer,via)
        VALUES (${organizationId},'customer',${input.customerId},'signup.provision','provision') ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING`);
      await tx.execute(sql`INSERT INTO organization_billing_association (organization_id,kind,provider_id,customer_id,status,writer,via)
        VALUES (${organizationId},'subscription',${input.subscriptionId},${input.customerId},NULL,'signup.provision','provision') ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING`);
    });
  }

  // --- slice 9: org-row writes ---

  async setStripeCustomerId(organizationId: string, customerId: string, writer?: BillingAssociationWriter): Promise<void> {
    await withBillingWriter(this.db, writer, tx => tx
      .update(organizationTable)
      .set({ stripeCustomerId: customerId })
      .where(eq(organizationTable.id, organizationId)));
  }

  async setSubscriptionState(
    organizationId: string,
    state: {
      stripeSubscriptionId: string | null;
      subscriptionStatus: string | null;
      currentPeriodEnd: Date | null;
    },
    writer?: BillingAssociationWriter,
  ): Promise<void> {
    await withBillingWriter(this.db, writer, tx => tx
      .update(organizationTable)
      .set({
        stripeSubscriptionId: state.stripeSubscriptionId,
        subscriptionStatus: state.subscriptionStatus,
        currentPeriodEnd: state.currentPeriodEnd,
      })
      .where(eq(organizationTable.id, organizationId)));
  }

  async attachStripeBilling(
    organizationId: string,
    cols: {
      stripeCustomerId: string;
      stripeSubscriptionId: string;
      subscriptionStatus: string;
      currentPeriodEnd: Date | null;
      metadata?: string;
    },
    writer?: BillingAssociationWriter,
  ): Promise<boolean> {
    const rows = await withBillingWriter(this.db, writer, tx => tx
      .update(organizationTable)
      .set({
        stripeCustomerId: cols.stripeCustomerId,
        stripeSubscriptionId: cols.stripeSubscriptionId,
        subscriptionStatus: cols.subscriptionStatus,
        currentPeriodEnd: cols.currentPeriodEnd,
        ...(cols.metadata !== undefined ? { metadata: cols.metadata } : {}),
      })
      .where(eq(organizationTable.id, organizationId)).returning({ id: organizationTable.id }));
    return rows.length === 1;
  }

  /** MED-489 §3.3: one INSERT … SELECT over the history itself, so only an
   *  organization that already recorded this subscription gains a row. No
   *  organization row is read, written or locked. */
  async recordSubscriptionObservation(observation: SubscriptionObservation, writer: BillingAssociationWriter): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO organization_billing_association
        (organization_id, kind, provider_id, customer_id, status, current_period_end, writer, via)
      SELECT holder.organization_id, 'subscription', ${observation.subscriptionId}::text, ${observation.customerId}::text,
        ${observation.status}::text, ${observation.currentPeriodEnd}::timestamptz, ${writer}::text, 'observation'
      FROM (SELECT DISTINCT organization_id FROM organization_billing_association
        WHERE kind = 'subscription' AND provider_id = ${observation.subscriptionId}::text) AS holder
      -- A fixed order, so concurrent observations take unique-key waits alike.
      ORDER BY holder.organization_id
      ON CONFLICT ON CONSTRAINT organization_billing_association_once DO NOTHING`);
  }

  async setMetadata(organizationId: string, metadata: string): Promise<void> {
    await this.db
      .update(organizationTable)
      .set({ metadata })
      .where(eq(organizationTable.id, organizationId));
  }

  // --- slice 9: seats + ownership ---

  /** Members plus every unexpired `pending` invitation at `now` (FIX-14):
   *  an expired invitation can't be accepted, so it holds no seat. */
  async countSeats(organizationId: string, now: Date): Promise<number> {
    const [members, pending] = await Promise.all([
      this.db
        .select({ c: count() })
        .from(memberTable)
        .where(eq(memberTable.organizationId, organizationId)),
      this.db
        .select({ c: count() })
        .from(invitationTable)
        .where(and(
          eq(invitationTable.organizationId, organizationId),
          eq(invitationTable.status, "pending"),
          gt(invitationTable.expiresAt, now),
        )),
    ]);
    return Number(members[0]?.c ?? 0) + Number(pending[0]?.c ?? 0);
  }

  /** Not part of `OrganizationRepositoryPort` (MED-598 moved the ownership
   *  transfer to its own ordered unit of work); kept for the token issuance
   *  test fixtures that demote a member under a held lock. */
  async setMemberRole(
    organizationId: string,
    memberId: string,
    role: string,
  ): Promise<void> {
    await this.db
      .update(memberTable)
      .set({ role })
      .where(and(
        eq(memberTable.id, memberId),
        eq(memberTable.organizationId, organizationId),
      ));
  }

  // --- provisioning: org/member rows written inside `provisionTx` ---

  async insertOrganization(row: {
    id: string;
    name: string;
    slug: string;
    createdAt: Date;
  }): Promise<void> {
    await this.db.insert(organizationTable).values(row);
  }

  async insertMember(row: {
    id: string;
    organizationId: string;
    userId: string;
    role: string;
    createdAt: Date;
  }): Promise<void> {
    await this.db.insert(memberTable).values(row);
  }

  async findMember(
    organizationId: string,
    userId: string,
  ): Promise<{ id: string } | null> {
    const row = await this.db
      .select({ id: memberTable.id })
      .from(memberTable)
      .where(and(
        eq(memberTable.organizationId, organizationId),
        eq(memberTable.userId, userId),
      ))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  /** MED-597: owner → that user's members (sorted) → their token children's
   *  session parents, then the DELETE, in its own primary transaction. The
   *  owner must be its first lock: never call this from a UnitOfWork
   *  transaction that already holds locks (it would nest). */
  async deleteMembershipsForUser(userId: string): Promise<void> {
    await runOrderedMembershipDeletion(this.db, tx => deleteMembersOrdered(tx, { userId }));
  }
}

import { and, asc, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../schema";
import { member, organization, user } from "../auth-schema";
import { userApiToken } from "../app-schema";
import type {
  LockedTransferMember, OwnershipTransferTransactionPort, OwnershipTransferUnitOfWork,
} from "../../services/ownership-transfer.service";

type AppDb = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

enum Phase { Start, Owner, Organization, Members }

/** MED-598 transfer statements, refusing any call out of the canonical
 *  owner → organization → member order (docs/design/session-revocation-lock-order.md). */
class DrizzleOwnershipTransferTransactionRepository implements OwnershipTransferTransactionPort {
  #phase = Phase.Start;
  #owner: string | null = null;
  #organization: string | null = null;
  #locked = new Set<string>();
  constructor(private readonly tx: Transaction) {}

  async lockActorOwner(userId: string) {
    this.advance(Phase.Start, Phase.Owner);
    const [row] = await this.tx.select({ banned: user.banned, banExpires: user.banExpires }).from(user).where(eq(user.id, userId)).for("update");
    if (row) this.#owner = userId;
    return row ?? null;
  }

  /** FOR SHARE, never FOR UPDATE: a member INSERT's FK check needs only KEY
   *  SHARE, and an organization deletion's FOR UPDATE still waits for it. */
  async lockOrganization(organizationId: string): Promise<boolean> {
    this.advance(Phase.Owner, Phase.Organization);
    const found = (await this.tx.select({ id: organization.id }).from(organization).where(eq(organization.id, organizationId)).for("share")).length === 1;
    if (found) this.#organization = organizationId;
    return found;
  }

  async lockMembers(organizationId: string, memberIds: readonly string[]): Promise<LockedTransferMember[]> {
    this.advance(Phase.Organization, Phase.Members);
    if (this.#organization !== organizationId || memberIds.length === 0) throw new Error("Ownership transfer lock order violation");
    const rows = await this.tx.select({ id: member.id, userId: member.userId, organizationId: member.organizationId, role: member.role })
      .from(member).where(and(eq(member.organizationId, organizationId), inArray(member.id, [...memberIds])))
      .orderBy(asc(member.id)).for("update");
    for (const row of rows) this.#locked.add(row.id);
    return rows;
  }

  async setMemberRole(memberId: string, role: "owner" | "admin"): Promise<void> {
    if (this.#phase !== Phase.Members || !this.#locked.has(memberId)) throw new Error("Ownership transfer lock order violation");
    const updated = await this.tx.update(member).set({ role }).where(and(eq(member.id, memberId), eq(member.organizationId, this.#organization!)))
      .returning({ id: member.id });
    if (updated.length !== 1) throw new Error("Member role was not updated");
  }

  /** F/2b: the presented token row, after the member locks (token rows
   *  follow members in the canonical order). Frozen against revocation by
   *  the owner lock. */
  async readCallerToken(tokenId: string, userId: string) {
    if (this.#phase !== Phase.Members || this.#owner !== userId) throw new Error("Ownership transfer lock order violation");
    const [row] = await this.tx.select({ id: userApiToken.id, userId: userApiToken.userId, organizationId: userApiToken.organizationId,
      memberId: userApiToken.memberId, revokedAt: userApiToken.revokedAt, expiresAt: userApiToken.expiresAt })
      .from(userApiToken).where(and(eq(userApiToken.id, tokenId), eq(userApiToken.userId, userId))).limit(1);
    return row ?? null;
  }

  private advance(from: Phase, to: Phase) {
    if (this.#phase !== from) throw new Error("Ownership transfer lock order violation");
    this.#phase = to;
  }
}

/** One primary READ COMMITTED transaction per transfer on the ROOT executor,
 *  so the actor's owner row is its first lock. */
export class DrizzleOwnershipTransferUnitOfWork implements OwnershipTransferUnitOfWork {
  constructor(private readonly db: AppDb) {}

  run<T>(work: (repos: { transfers: OwnershipTransferTransactionPort }) => Promise<T>): Promise<T> {
    return this.db.transaction(tx => work({ transfers: new DrizzleOwnershipTransferTransactionRepository(tx) }),
      { isolationLevel: "read committed", accessMode: "read write" });
  }
}

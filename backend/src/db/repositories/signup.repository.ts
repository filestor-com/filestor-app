import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import {
  pendingUser,
  signupIntent,
  signupIntentDailyCount,
  signupToken,
  signupVerification,
} from "../app-schema";
import type { DbExecutor } from "../executor";
import type {
  SignupIntentPatch,
  SignupIntentRow,
  SignupRepository,
  SignupTokenRef,
  SignupVerificationRow,
} from "../../services/signup-ports";

/** Drizzle implementation of SignupRepository — the five signup-wizard
 *  tables as one aggregate. Every query moved verbatim from
 *  signup-verification.service.ts / signup-intent.service.ts; the
 *  services keep hashing, normalization, TTL policy, and error mapping. */
export class DrizzleSignupRepository implements SignupRepository {
  constructor(private readonly db: DbExecutor) {}

  async claimPendingSend(params: {
    id: string;
    email: string;
    name: string;
    now: Date;
    pendingExpiresAt: Date;
    windowStartCutoff: Date;
    max: number;
  }): Promise<boolean> {
    const claimed = await this.db
      .insert(pendingUser)
      .values({
        id: params.id,
        email: params.email,
        name: params.name,
        createdAt: params.now,
        expiresAt: params.pendingExpiresAt,
        sendCount: 1,
        windowStartedAt: params.now,
      })
      .onConflictDoUpdate({
        target: pendingUser.email,
        set: {
          name: params.name,
          expiresAt: params.pendingExpiresAt,
          sendCount: sql`CASE WHEN ${pendingUser.windowStartedAt} IS NULL OR ${pendingUser.windowStartedAt} < ${params.windowStartCutoff} THEN 1 ELSE ${pendingUser.sendCount} + 1 END`,
          windowStartedAt: sql`CASE WHEN ${pendingUser.windowStartedAt} IS NULL OR ${pendingUser.windowStartedAt} < ${params.windowStartCutoff} THEN ${params.now} ELSE ${pendingUser.windowStartedAt} END`,
        },
        setWhere: sql`${pendingUser.windowStartedAt} IS NULL OR ${pendingUser.windowStartedAt} < ${params.windowStartCutoff} OR ${pendingUser.sendCount} < ${params.max}`,
      })
      .returning({ sendCount: pendingUser.sendCount });
    return claimed.length > 0;
  }

  async deleteVerificationsForEmail(email: string): Promise<void> {
    await this.db.delete(signupVerification).where(eq(signupVerification.email, email));
  }

  async insertVerification(row: {
    id: string;
    email: string;
    codeHash: string;
    attempts: number;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void> {
    await this.db.insert(signupVerification).values(row);
  }

  async deleteVerificationByEmailAndHash(email: string, codeHash: string): Promise<void> {
    await this.db.delete(signupVerification).where(
      and(eq(signupVerification.email, email), eq(signupVerification.codeHash, codeHash)),
    );
  }

  async findVerificationByEmail(email: string): Promise<SignupVerificationRow | null> {
    const row = await this.db
      .select()
      .from(signupVerification)
      .where(eq(signupVerification.email, email))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async deleteVerificationById(id: string): Promise<void> {
    await this.db.delete(signupVerification).where(eq(signupVerification.id, id));
  }

  async reserveVerificationAttempt(id: string, maxAttempts: number, now: Date): Promise<{ codeHash: string } | null> {
    const [row] = await this.db
      .update(signupVerification)
      .set({ attempts: sql`${signupVerification.attempts} + 1` })
      .where(and(
        eq(signupVerification.id, id),
        lt(signupVerification.attempts, maxAttempts),
        gt(signupVerification.expiresAt, now),
      ))
      .returning({ codeHash: signupVerification.codeHash });
    return row ?? null;
  }

  async redeemVerification(id: string, codeHash: string): Promise<boolean> {
    const deleted = await this.db
      .delete(signupVerification)
      .where(and(eq(signupVerification.id, id), eq(signupVerification.codeHash, codeHash)))
      .returning({ id: signupVerification.id });
    return deleted.length > 0;
  }

  async insertSignupToken(row: {
    id: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    createdAt: Date;
  }): Promise<void> {
    await this.db.insert(signupToken).values(row);
  }

  async findSignupToken(email: string, tokenHash: string): Promise<SignupTokenRef | null> {
    const row = await this.db
      .select({ id: signupToken.id, expiresAt: signupToken.expiresAt })
      .from(signupToken)
      .where(and(eq(signupToken.email, email), eq(signupToken.tokenHash, tokenHash)))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async deleteSignupTokenById(id: string): Promise<void> {
    await this.db.delete(signupToken).where(eq(signupToken.id, id));
  }

  async deleteSignupToken(email: string, tokenHash: string): Promise<void> {
    await this.db
      .delete(signupToken)
      .where(and(eq(signupToken.email, email), eq(signupToken.tokenHash, tokenHash)));
  }

  async claimSignupToken(email: string, tokenHash: string, now: Date): Promise<boolean> {
    const claimed = await this.db
      .delete(signupToken)
      .where(and(
        eq(signupToken.email, email),
        eq(signupToken.tokenHash, tokenHash),
        gt(signupToken.expiresAt, now),
      ))
      .returning({ id: signupToken.id });
    return claimed.length > 0;
  }

  async deletePendingUser(email: string): Promise<void> {
    await this.db.delete(pendingUser).where(eq(pendingUser.email, email));
  }

  async purgeExpired(now: Date): Promise<void> {
    await this.db.delete(signupVerification).where(lt(signupVerification.expiresAt, now));
    await this.db.delete(signupToken).where(lt(signupToken.expiresAt, now));
    await this.db.delete(pendingUser).where(lt(pendingUser.expiresAt, now));
  }

  async consumeDailyQuota(day: string): Promise<number> {
    const rows = await this.db
      .insert(signupIntentDailyCount)
      .values({ day, count: 1 })
      .onConflictDoUpdate({
        target: signupIntentDailyCount.day,
        set: { count: sql`${signupIntentDailyCount.count} + 1` },
      })
      .returning({ count: signupIntentDailyCount.count });
    return rows[0]?.count ?? 0;
  }

  async insertIntent(row: {
    id: string;
    tokenHash: string;
    provider: string;
    email: string;
    name: string;
    googleSub?: string | null;
    image?: string | null;
    passwordHash?: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.insert(signupIntent).values(row);
  }

  async findIntentByTokenHash(tokenHash: string): Promise<SignupIntentRow | null> {
    const row = await this.db
      .select()
      .from(signupIntent)
      .where(eq(signupIntent.tokenHash, tokenHash))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async findIntentById(id: string): Promise<SignupIntentRow | null> {
    const row = await this.db
      .select()
      .from(signupIntent)
      .where(eq(signupIntent.id, id))
      .limit(1)
      .then((rows) => rows[0]);
    return row ?? null;
  }

  async updateIntent(id: string, patch: SignupIntentPatch): Promise<void> {
    await this.db.update(signupIntent).set(patch).where(eq(signupIntent.id, id));
  }

  async claimIntentSession(id: string, now: Date): Promise<boolean> {
    const rows = await this.db
      .update(signupIntent)
      .set({ sessionIssuedAt: now })
      .where(and(eq(signupIntent.id, id), isNull(signupIntent.sessionIssuedAt)))
      .returning({ id: signupIntent.id });
    return rows.length === 1;
  }

  async purgeExpiredIntents(now: Date): Promise<void> {
    await this.db.delete(signupIntent).where(lt(signupIntent.expiresAt, now));
  }
}

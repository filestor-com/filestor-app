import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./schema";
import type { DbTransaction } from "./executor";
import type { UnitOfWork } from "../services/unit-of-work";

/** Drizzle implementation of the service-owned UnitOfWork port.
 *  `bind` constructs the domain's repository bundle against the
 *  transaction executor so the callback never sees a drizzle type. */
export class DrizzleUnitOfWork<Repos> implements UnitOfWork<Repos> {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>,
    private readonly bind: (tx: DbTransaction) => Repos,
  ) {}

  run<T>(fn: (repos: Repos) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(this.bind(tx)));
  }
}

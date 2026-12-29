// Shared executor type for repositories: the pooled database handle or
// a transaction bound inside DrizzleUnitOfWork.run (db/unit-of-work.ts).
// Both expose the same query surface, so a repository built for tests
// or a service composed inside a transaction never has to care which
// one it holds.
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { NodePgDatabase, NodePgTransaction } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

export type DbTransaction = NodePgTransaction<typeof schema, ExtractTablesWithRelations<typeof schema>>;
export type DbExecutor = NodePgDatabase<typeof schema> | DbTransaction;

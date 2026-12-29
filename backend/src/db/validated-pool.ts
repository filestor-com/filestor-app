import { StrictDriverPool, type DatabaseConnectionValidation, type StrictPool } from "./strict-database";

export { DatabaseValidationError } from "./strict-database";
export type { DatabaseConnectionValidation, DatabaseValidationFailure, StrictPool, StrictLease } from "./strict-database";

/** Finite test-owner entry point. The driver is private to db composition. */
export function createValidatedPool(connectionString: string, validation: DatabaseConnectionValidation, max = 10): StrictPool {
  return new StrictDriverPool(connectionString, validation, max).getPublicPool();
}

// UnitOfWork — the service-owned port for cross-repository transactions.
//
// `run(fn)` hands the callback a bundle of repositories already bound to
// one transaction executor, so a use-case like "delete the agent AND its
// agent-backed roots atomically" never threads a drizzle transaction type
// through a service interface (which the dependency rules forbid).
//
// `Repos` is the per-domain repository bundle the consuming service
// declares beside its other ports — `ProvisioningUnitOfWork`
// (signup-ports.ts), `OrgUnitOfWork` (billing-ports.ts), and
// `AgentUnitOfWork` (agent-ports.ts, `{ agents; roots }`). The Drizzle
// implementation is db/unit-of-work.ts; bundles are bound at the
// composition roots (index.ts, db/signup-deps.ts).
export interface UnitOfWork<Repos> {
  run<T>(fn: (repos: Repos) => Promise<T>): Promise<T>;
}

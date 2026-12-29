import type { AnyElysia } from 'elysia';
import { version as elysiaVersion } from 'elysia/package.json';
import { API_TOKEN_BILLING_HANDOFF_OPERATIONS, API_TOKEN_BILLING_MUTATION_OPERATIONS, type ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';

const REVIEWED_ELYSIA_VERSION = '1.4.30';
const IDENTITIES = new Set<string>(Object.values({ ...API_TOKEN_BILLING_HANDOFF_OPERATIONS, ...API_TOKEN_BILLING_MUTATION_OPERATIONS }).map(value => value.identity));
type Route = AnyElysia['routes'][number];
type Registration = { route: Route; handler: Route['handler']; policy: unknown };
type Attestation = { app: AnyElysia; parent: Function; add: (...args: unknown[]) => unknown; registrations: Map<string, Registration>; failed: boolean };
const attestedPolicies = new WeakMap<ReadonlyMap<string, ApiTokenRoutePolicy>, Attestation>();

export class BillingHandoffRegistrationError extends Error {
  constructor(readonly code: 'DUPLICATE_BILLING_HANDOFF_ROUTE' | 'BILLING_HANDOFF_REGISTRATION_UNAVAILABLE') {
    super(code === 'DUPLICATE_BILLING_HANDOFF_ROUTE'
      ? 'Duplicate billing handoff route registration' : 'Billing handoff registration requires the reviewed Elysia runtime');
    this.name = 'BillingHandoffRegistrationError';
  }
}

export function assertBillingHandoffRegistrationRuntime(version: string, add: unknown): asserts add is Function {
  if (version !== REVIEWED_ELYSIA_VERSION || typeof add !== 'function') {
    throw new BillingHandoffRegistrationError('BILLING_HANDOFF_REGISTRATION_UNAVAILABLE');
  }
}

/** Elysia 1.4.30 replaces duplicate method/path history before a final route
 * census can observe it. Intercept that instance's add seam before replacement,
 * only for the six PAT billing handoffs/mutations. No prototype/global mutation or changed
 * forwarding for ordinary registrations. Upgrade requires re-review: silently
 * losing this private seam must never re-enable handoff admission. */
export function protectBillingHandoffRegistrations<App extends AnyElysia>(app: App, enabled: boolean) {
  if (!enabled) return { app, attest: (policies: ReadonlyMap<string, ApiTokenRoutePolicy>) => policies };
  const original: unknown = Reflect.get(app, 'add');
  assertBillingHandoffRegistrationRuntime(elysiaVersion, original);
  const parent: unknown = Reflect.get(app, 'getParent');
  if (typeof parent !== 'function') throw new BillingHandoffRegistrationError('BILLING_HANDOFF_REGISTRATION_UNAVAILABLE');
  const registrations = new Map<string, Registration>();
  const seen = new Set<string>();
  const state: Attestation = { app, parent, registrations, failed: false, add: guardedAdd };
  function guardedAdd(this: AnyElysia, ...args: unknown[]) {
    // The pinned add normalizes the leading slash and then the instance prefix.
    // Forward the untouched arguments and receiver after checking the identity.
    const [method, inputPath, , , options] = args;
    if (this !== app || typeof method !== 'string' || typeof inputPath !== 'string') {
      return Reflect.apply(original as Function, this, args);
    }
    const path = inputPath !== '' && !inputPath.startsWith('/') ? '/' + inputPath : inputPath;
    const prefix = (options as { skipPrefix?: boolean } | undefined)?.skipPrefix ? '' : app.config.prefix ?? '';
    const identity = `${method} ${prefix}${path}`;
    if (!IDENTITIES.has(identity)) return Reflect.apply(original as Function, this, args);
    if (seen.has(identity)) throw new BillingHandoffRegistrationError('DUPLICATE_BILLING_HANDOFF_ROUTE');
    seen.add(identity);
    try {
      const result = Reflect.apply(original as Function, this, args);
      const route = app.routes.find(value => `${value.method} ${value.path}` === identity);
      if (!route) throw new BillingHandoffRegistrationError('BILLING_HANDOFF_REGISTRATION_UNAVAILABLE');
      registrations.set(identity, { route, handler: route.handler, policy: route.hooks.detail?.['x-filestor-api-token'] });
      return result;
    } catch (error) {
      state.failed = true;
      throw error;
    }
  }
  // The attestation also checks this exact descriptor before every admission.
  Object.defineProperty(app, 'add', { value: guardedAdd, writable: false, configurable: false });
  return { app, attest(policies: ReadonlyMap<string, ApiTokenRoutePolicy>) {
    if (state.failed || Reflect.get(app, 'getParent') !== parent || Reflect.apply(parent, app, []) !== null) {
      throw new BillingHandoffRegistrationError('BILLING_HANDOFF_REGISTRATION_UNAVAILABLE');
    }
    for (const [identity, policy] of policies) {
      if (IDENTITIES.has(identity) && (policy.mode === 'billing-handoff' || policy.mode === 'billing-mutation') && !registrations.has(identity)) {
        throw new BillingHandoffRegistrationError('BILLING_HANDOFF_REGISTRATION_UNAVAILABLE');
      }
    }
    attestedPolicies.set(policies, state);
    return policies;
  } };
}

/** A standard Elysia function plugin captures the boundary's actual host.
 * A receipt belongs to that final app, never its mutable/shareable store.
 * Elysia reparents a completed app when mounting it as a plugin; expire its
 * receipt then, rather than export authority into a new unguarded parent. */
export function hasBillingHandoffRegistration(
  policies: ReadonlyMap<string, ApiTokenRoutePolicy>, identity: string, host: AnyElysia,
): boolean {
  const state = attestedPolicies.get(policies), registration = state?.registrations.get(identity);
  if (!state || state.failed || !registration || host !== state.app
    || Reflect.get(state.app, 'getParent') !== state.parent
    || Reflect.apply(state.parent, state.app, []) !== null
    || Object.getOwnPropertyDescriptor(state.app, 'add')?.value !== state.add) return false;
  const route = state.app.routes.find(value => `${value.method} ${value.path}` === identity);
  return route === registration.route && route.handler === registration.handler
    && route.hooks.detail?.['x-filestor-api-token'] === registration.policy;
}

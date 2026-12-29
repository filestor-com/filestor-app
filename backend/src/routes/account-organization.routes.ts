import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { AccountOrganizationOperation, AccountOrganizationScope, ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';
import { AccountOrganizationError, type AccountOrganizationService } from '../services/account-organization.service';
import type { AccountMembershipService } from '../services/account-membership.service';
import {
  createAccountOrganizationAuth, readAccountOrganizationBody, requireNoAccountOrganizationBody, requireNoAccountOrganizationQuery,
} from '../middleware/account-organization-auth';
import {
  presentAccountOrganizationCreated, presentAccountOrganizations, presentAccountOrganizationSlugCheck,
} from './presenters/account-organization.presenter';

// No Elysia body/query schema and no body parsing: credential-class admission
// precedes all input handling.
const policy = (operation: AccountOrganizationOperation, scope: AccountOrganizationScope) => ({ parse: 'none' as const, detail: { 'x-filestor-api-token': {
  mode: 'account-organizations', operation, scopes: [scope], billing: 'source-delegated',
} satisfies ApiTokenRoutePolicy } });

/** F/3 token-native own-account organization directory, slug check and create
 * (PAT only; docs/design/api-token-account-organizations.md), and F/2a's leave
 * of one of the user's own memberships (docs/design/api-token-organization-mutations.md §5).
 * The actor is always the token's own user; sessions keep the Better Auth endpoints. */
export function createAccountOrganizationRoutes(auth: Auth, suppliedService?: AccountOrganizationService, accessPolicy?: ApiTokenAccessPolicyService,
  suppliedMemberships?: AccountMembershipService) {
  const service = () => {
    if (!suppliedService) throw new AccountOrganizationError('ACCOUNT_ORGANIZATIONS_UNAVAILABLE');
    return suppliedService;
  };
  const memberships = () => {
    if (!suppliedMemberships) throw new AccountOrganizationError('ACCOUNT_ORGANIZATIONS_UNAVAILABLE');
    return suppliedMemberships;
  };
  return new Elysia({ prefix: '/api/account' })
    .use(createAccountOrganizationAuth(auth, accessPolicy))
    .get('/organizations', async ({ request, organizationIdentity }) => {
      const identity = organizationIdentity('account.organizations.list');
      requireNoAccountOrganizationQuery(request); requireNoAccountOrganizationBody(request);
      return presentAccountOrganizations(await service().list(identity));
    }, policy('account.organizations.list', 'account:organizations:read'))
    .post('/organization-slugs/check', async ({ request, organizationIdentity }) => {
      const identity = organizationIdentity('account.organizationSlugs.check');
      requireNoAccountOrganizationQuery(request);
      const { slug } = await readAccountOrganizationBody(request, ['slug']);
      return presentAccountOrganizationSlugCheck(await service().checkSlug(identity, slug));
    }, policy('account.organizationSlugs.check', 'account:organizations:create'))
    .post('/organizations', async ({ request, organizationIdentity, set }) => {
      const identity = organizationIdentity('account.organizations.create');
      requireNoAccountOrganizationQuery(request);
      const { name, slug } = await readAccountOrganizationBody(request, ['name', 'slug']);
      const created = presentAccountOrganizationCreated(await service().create(identity, { name, slug }));
      set.status = 201;
      return created;
    }, policy('account.organizations.create', 'account:organizations:create'))
    // 204 even when the left membership was the token's own: its cascade
    // removed the presenting token, so a lost reply is outcome-unknown.
    .post('/organizations/:organizationId/leave', async ({ request, params, organizationIdentity, set }) => {
      const identity = organizationIdentity('account.organizations.leave');
      requireNoAccountOrganizationQuery(request); requireNoAccountOrganizationBody(request);
      await memberships().leave(identity, params.organizationId);
      set.status = 204;
    }, policy('account.organizations.leave', 'account:memberships:manage'));
}

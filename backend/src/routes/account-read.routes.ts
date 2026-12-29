import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { AccountReadOperation, ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';
import { AccountReadError, type AccountReadService } from '../services/account-read.service';
import { createPrincipalReadAuth, requireNoReadQuery, requireNoReadBody } from '../middleware/principal-read-auth';
import { presentAccountProfile, presentLinkedAccounts } from './presenters/account-read.presenter';

const readPolicy = (operation: AccountReadOperation, scope: 'account:profile:read' | 'account:accounts:read') => ({ detail: { 'x-filestor-api-token': {
  mode: 'account-read', operation, scopes: [scope], billing: 'source-delegated',
} satisfies ApiTokenRoutePolicy } });

/** J/1 own-account metadata. One real session or one PAT; no user selector,
 * no query/body, no Better Auth wildcard forwarding and no provider call. */
export function createAccountReadRoutes(auth: Auth, suppliedService?: AccountReadService, policy?: ApiTokenAccessPolicyService) {
  const service = () => {
    if (!suppliedService) throw new AccountReadError('ACCOUNT_READ_UNAVAILABLE');
    return suppliedService;
  };
  return new Elysia({ prefix: '/api/account' })
    .use(createPrincipalReadAuth(auth, policy, ['account-read']))
    .get('/profile', async ({ request, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentAccountProfile(await service().profile(identity));
    }, readPolicy('account.profile.get', 'account:profile:read'))
    .get('/linked-accounts', async ({ request, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentLinkedAccounts(await service().linkedAccounts(identity));
    }, readPolicy('account.linkedAccounts.list', 'account:accounts:read'));
}

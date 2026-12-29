import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { AccountSessionOperation, AccountSessionScope, ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';
import { AccountSessionError, type AccountSessionService } from '../services/account-session.service';
import { createAccountSessionAuth, hasSessionRequestContent, readRevokeAllQuery } from '../middleware/account-session-auth';
import { hasTokenRequestInput } from '../middleware/api-token-self-auth';
import { presentAccountSessions } from './presenters/account-session.presenter';

// No Elysia body/query/params schema and no body parsing: credential-class
// admission precedes all input handling, and ID shape is the service's 404.
const policy = (operation: AccountSessionOperation, scope: AccountSessionScope) => ({ parse: 'none' as const, detail: { 'x-filestor-api-token': {
  mode: 'account-session', operation, scopes: [scope], billing: 'cleanup',
} satisfies ApiTokenRoutePolicy } });
const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

/** J/2 token-native own browser sessions (PAT only;
 * docs/design/api-token-own-sessions.md). List needs `account:sessions:read`;
 * both sign-outs need `account:sessions:revoke`. Browsers keep Better Auth's
 * /api/auth session endpoints. No session token is ever returned or taken,
 * and no API token is ever revoked here. */
export function createAccountSessionRoutes(auth: Auth, suppliedService?: AccountSessionService, accessPolicy?: ApiTokenAccessPolicyService) {
  const service = () => {
    if (!suppliedService) throw new AccountSessionError('ACCOUNT_SESSION_UNAVAILABLE');
    return suppliedService;
  };
  return new Elysia({ prefix: '/api/account' })
    .use(createAccountSessionAuth(auth, accessPolicy))
    .get('/sessions', async ({ request, sessionIdentity }) => {
      const identity = sessionIdentity('account.sessions.list');
      if (hasTokenRequestInput(request)) throw new AccountSessionError('ACCOUNT_SESSION_INVALID_INPUT');
      return presentAccountSessions(await service().list(identity));
    }, policy('account.sessions.list', 'account:sessions:read'))
    .delete('/sessions/:id', async ({ request, params, sessionIdentity }) => {
      const identity = sessionIdentity('account.sessions.revoke');
      await service().revoke(identity, params.id, { unexpectedInput: hasTokenRequestInput(request) });
      return noContent();
    }, policy('account.sessions.revoke', 'account:sessions:revoke'))
    .delete('/sessions', async ({ request, sessionIdentity }) => {
      const identity = sessionIdentity('account.sessions.revokeAll');
      await service().revokeAll(identity, { except: readRevokeAllQuery(request), unexpectedInput: hasSessionRequestContent(request) });
      return noContent();
    }, policy('account.sessions.revokeAll', 'account:sessions:revoke'));
}

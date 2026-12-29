import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy, TokenManagementOperation, TokenManagementScope } from '../services/api-token-access-policy.service';
import { ApiTokenSelfError, type ApiTokenSelfService } from '../services/api-token-self.service';
import { createApiTokenSelfAuth, hasTokenRequestInput, readTokenJsonInput, readTokenListQuery } from '../middleware/api-token-self-auth';
import { presentApiToken } from './presenters/api-tokens.presenter';

// No Elysia body/query/params schema and no body parsing: credential-class
// admission precedes all input handling, and ID shape is the service's 404.
const policy = (operation: TokenManagementOperation, scope?: TokenManagementScope) => ({ parse: 'none' as const, detail: { 'x-filestor-api-token': {
  mode: 'token-management', operation, scopes: scope ? [scope] : [], billing: 'cleanup',
} satisfies ApiTokenRoutePolicy } });
const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

/** J/3 token-native lifecycle adapters (PAT only). Self inspect/revoke need no
 * scope; owned-token metadata, rename and revoke each need one exact account
 * grant. Session callers use the D/5 /api/account/api-tokens routes. No mint,
 * reveal, rotation, scope/expiry change or un-revoke exists here. */
export function createApiTokenSelfRoutes(auth: Auth, suppliedService?: ApiTokenSelfService, accessPolicy?: ApiTokenAccessPolicyService) {
  const service = () => {
    if (!suppliedService) throw new ApiTokenSelfError('API_TOKEN_STORAGE_UNAVAILABLE');
    return suppliedService;
  };
  return new Elysia({ prefix: '/api/token' })
    .use(createApiTokenSelfAuth(auth, accessPolicy))
    .get('/self', async ({ request, tokenIdentity }) => {
      const identity = tokenIdentity('apiToken.self.get');
      if (hasTokenRequestInput(request)) throw new ApiTokenSelfError('API_TOKEN_INVALID_INPUT');
      return presentApiToken(await service().self(identity));
    }, policy('apiToken.self.get'))
    .delete('/self', async ({ request, tokenIdentity }) => {
      const identity = tokenIdentity('apiToken.self.revoke');
      await service().revokeSelf(identity, { unexpectedInput: hasTokenRequestInput(request) });
      return noContent();
    }, policy('apiToken.self.revoke'))
    .get('/owned', async ({ request, tokenIdentity }) => {
      const identity = tokenIdentity('apiToken.owned.list');
      const result = await service().list(identity, readTokenListQuery(request));
      return { items: result.items.map(presentApiToken), nextCursor: result.nextCursor };
    }, policy('apiToken.owned.list', 'account:tokens:read'))
    .patch('/owned/:id', async ({ request, params, tokenIdentity }) => {
      const identity = tokenIdentity('apiToken.owned.rename');
      return presentApiToken(await service().rename(identity, params.id, await readTokenJsonInput(request)));
    }, policy('apiToken.owned.rename', 'account:tokens:rename'))
    .delete('/owned/:id', async ({ request, params, tokenIdentity }) => {
      const identity = tokenIdentity('apiToken.owned.revoke');
      await service().revoke(identity, params.id, { unexpectedInput: hasTokenRequestInput(request) });
      return noContent();
    }, policy('apiToken.owned.revoke', 'account:tokens:revoke'));
}

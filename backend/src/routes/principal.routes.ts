import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';
import type { PrincipalReadService } from '../services/principal-read.service';
import { ApiTokenAuthenticationError } from '../services/api-token-principal.service';
import { createPrincipalReadAuth, requireNoReadQuery, requireNoReadBody } from '../middleware/principal-read-auth';
import { presentPrincipal } from './presenters/principal.presenter';

export function createPrincipalRoutes(auth: Auth, service?: PrincipalReadService, policy?: ApiTokenAccessPolicyService) {
  return new Elysia()
    .use(createPrincipalReadAuth(auth, policy))
    .get('/api/principal', async ({ request, readIdentity }) => {
      const identity = await readIdentity();
      requireNoReadQuery(request);
      requireNoReadBody(request);
      if (!service) throw new ApiTokenAuthenticationError('AUTH_CHECK_UNAVAILABLE');
      return presentPrincipal(await service.read(identity));
    }, { detail: { 'x-filestor-api-token': {
      mode: 'principal-metadata', operation: 'principal.get', scopes: [], billing: 'metadata',
    } satisfies ApiTokenRoutePolicy } });
}

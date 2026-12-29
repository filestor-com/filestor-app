import { Elysia, t } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy, OrganizationReadOperation } from '../services/api-token-access-policy.service';
import { OrganizationReadError, type OrganizationReadService } from '../services/organization-read.service';
import { createPrincipalReadAuth, requireNoReadQuery, requireNoReadBody, readPermissionBody } from '../middleware/principal-read-auth';
import { readOrganizationInvitationQuery, readOrganizationMemberQuery, readOrganizationMemberTarget } from '../middleware/organization-member-query';
import { presentOrganization, presentOrganizationMember, presentOrganizationRole, presentOrganizationPermissions, presentOrganizationMembers } from './presenters/organization-read.presenter';
import { presentOrganizationInvitations } from './presenters/organization-invitation.presenter';

const readPolicy = (operation: OrganizationReadOperation, scope: 'organization:read' | 'members:read' | 'invitations:read' = 'organization:read') => ({ detail: { 'x-filestor-api-token': {
  mode: 'organization-read', operation, scopes: [scope], billing: 'source-delegated',
} satisfies ApiTokenRoutePolicy } });

export function createOrganizationReadRoutes(auth: Auth, suppliedService?: OrganizationReadService, policy?: ApiTokenAccessPolicyService) {
  const service = () => {
    if (!suppliedService) throw new OrganizationReadError('ORGANIZATION_READ_UNAVAILABLE');
    return suppliedService;
  };
  return new Elysia({ prefix: '/api/organization' })
    .use(createPrincipalReadAuth(auth, policy))
    .get('', async ({ request, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentOrganization(await service().summary(identity));
    }, readPolicy('organization.get'))
    .get('/member', async ({ request, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentOrganizationMember(await service().member(identity));
    }, readPolicy('organization.member.get'))
    .get('/member/role', async ({ request, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentOrganizationRole(await service().role(identity));
    }, readPolicy('organization.member.role.get'))
    .get('/members', async ({ request, readIdentity }) => {
      const identity = await readIdentity();
      const query = readOrganizationMemberQuery(request);
      requireNoReadBody(request);
      return presentOrganizationMembers(await service().listMembers(identity, query));
    }, readPolicy('organization.members.list', 'members:read'))
    // G/1 §3: membership gate (source parity); IDs only for a live role that
    // may cancel invitations.
    .get('/invitations', async ({ request, readIdentity }) => {
      const identity = await readIdentity();
      const query = readOrganizationInvitationQuery(request);
      requireNoReadBody(request);
      return presentOrganizationInvitations(await service().listInvitations(identity, query));
    }, readPolicy('organization.invitations.list', 'invitations:read'))
    .get('/members/by-user/:userId/role', async ({ request, params, readIdentity }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      requireNoReadBody(request);
      return presentOrganizationRole(await service().memberRoleByUser(identity, readOrganizationMemberTarget(params.userId)));
    }, readPolicy('organization.members.role.get', 'members:read'))
    .post('/permissions/check', async ({ request, readIdentity, body }) => {
      const identity = await readIdentity(); requireNoReadQuery(request);
      return presentOrganizationPermissions(await service().checkPermissions(identity, readPermissionBody(body)));
    }, { ...readPolicy('organization.permissions.check'), body: t.Unknown() });
}

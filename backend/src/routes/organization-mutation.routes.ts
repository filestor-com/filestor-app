import { Elysia } from 'elysia';
import type { Auth } from '../auth';
import type { ApiTokenAccessPolicyService, ApiTokenRoutePolicy } from '../services/api-token-access-policy.service';
import { API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS } from '../services/api-token-access-policy.service';
import type { AuditService } from '../services/audit.service';
import { OrganizationMutationError, type OrganizationMutationService } from '../services/organization-mutation.service';
import { OrganizationInvitationError, type OrganizationInvitationService } from '../services/organization-invitation.service';
import type { OrganizationInvitationCreateRequest } from '../services/organization-invitation-ports';
import {
  createOrganizationMutationAuth, readOrganizationInvitationCreateBody, readOrganizationSettingsBody, requireNoOrganizationMutationQuery,
  requireNoOrganizationMutationBody,
} from '../middleware/organization-mutation-auth';
import { apiTokenActionProofGate, apiTokenActionProofParamsGate, apiTokenActionReviewedState } from '../middleware/api-token-boundary';
import { presentOrganizationSettings } from './presenters/organization-mutation.presenter';
import { presentOrganizationInvitationCanceled, presentOrganizationInvitationCreated } from './presenters/organization-invitation.presenter';

const UPDATE = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS['organization.bound.update'];
const DELETE = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS['organization.bound.delete'];
const INVITE = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS['organization.invitations.create'];
const CANCEL = API_TOKEN_ORGANIZATION_MUTATION_OPERATIONS['organization.invitations.cancel'];

/** F/2 token-native bound-organization mutations, PAT only
 * (docs/design/api-token-organization-mutations.md §2.1, §3). No Elysia body or
 * query schema and no body parsing: credential-class admission precedes all
 * input handling. The target is always the token's bound organization. */
export function createOrganizationMutationRoutes(auth: Auth, auditService: AuditService | undefined, suppliedService?: OrganizationMutationService,
  accessPolicy?: ApiTokenAccessPolicyService, suppliedInvitations?: OrganizationInvitationService) {
  const service = () => {
    if (!suppliedService) throw new OrganizationMutationError('ORGANIZATION_MUTATION_UNAVAILABLE');
    return suppliedService;
  };
  const invitations = () => {
    if (!suppliedInvitations) throw new OrganizationInvitationError('ORGANIZATION_INVITATIONS_UNAVAILABLE');
    return suppliedInvitations;
  };
  return new Elysia({ prefix: '/api/organization' })
    .use(createOrganizationMutationAuth(auth, accessPolicy, auditService))
    .patch('', async ({ request, organizationMutation }) => {
      const { identity, audit } = organizationMutation('organization.bound.update');
      requireNoOrganizationMutationQuery(request);
      const change = await readOrganizationSettingsBody(request);
      return presentOrganizationSettings(await service().update(identity, change, audit));
    }, { parse: 'none', detail: { 'x-filestor-api-token': {
      mode: 'organization-mutation', operation: 'organization.bound.update', scopes: [UPDATE.scope], permission: UPDATE.permission,
      billing: UPDATE.billing, humanProof: UPDATE.humanProof,
    } satisfies ApiTokenRoutePolicy } })
    // F/2b §7: proof-required and self-destructive. The local transform runs
    // the pre-gate refusals (non-empty workspace, unverified billing) after
    // admission and before the J/4 params gate, the first beforeHandle, so no
    // approval request is created for a deletion that cannot run.
    .delete('', async ({ request, organizationMutation, set }) => {
      const { identity } = organizationMutation('organization.bound.delete');
      await service().delete(identity, apiTokenActionReviewedState(request));
      set.status = 204;
    }, { parse: 'none',
      transform: async ({ request, organizationMutation }) => {
        const { identity } = organizationMutation('organization.bound.delete', 'pre-gate');
        requireNoOrganizationMutationQuery(request); requireNoOrganizationMutationBody(request);
        await service().precheckDelete(identity);
      },
      beforeHandle: [apiTokenActionProofParamsGate],
      detail: { 'x-filestor-api-token': {
        mode: 'organization-mutation', operation: 'organization.bound.delete', scopes: [DELETE.scope], permission: DELETE.permission,
        billing: DELETE.billing, humanProof: DELETE.humanProof,
      } satisfies ApiTokenRoutePolicy } })
    // G/1 §4 (docs/design/api-token-invitations-membership.md): every
    // creation needs an action proof. The local transform reads and validates
    // the closed body after admission and runs the pre-gate refusals, then
    // hands the frozen, validated body to the J/4 gate (the first
    // beforeHandle) and the handler as the route input.
    .post('/invitations', async ({ body, organizationMutation, set }) => {
      const { identity, audit, actionProof } = organizationMutation('organization.invitations.create');
      const created = await invitations().create(identity, body as OrganizationInvitationCreateRequest, actionProof, audit);
      set.status = 201;
      return presentOrganizationInvitationCreated(created);
    }, { parse: 'none',
      transform: async (context) => {
        const { identity } = context.organizationMutation('organization.invitations.create', 'pre-gate');
        requireNoOrganizationMutationQuery(context.request);
        const request = await readOrganizationInvitationCreateBody(context.request);
        await invitations().precheckCreate(identity, request);
        (context as { body: unknown }).body = request;
      },
      beforeHandle: [apiTokenActionProofGate],
      detail: { 'x-filestor-api-token': {
        mode: 'organization-mutation', operation: 'organization.invitations.create', scopes: [INVITE.scope], permission: INVITE.permission,
        billing: INVITE.billing, humanProof: INVITE.humanProof,
      } satisfies ApiTokenRoutePolicy } })
    // G/1 §5: cancel one pending invitation of the bound organization (NP).
    .post('/invitations/:invitationId/cancel', async ({ request, params, organizationMutation }) => {
      const { identity, audit } = organizationMutation('organization.invitations.cancel');
      requireNoOrganizationMutationQuery(request); requireNoOrganizationMutationBody(request);
      return presentOrganizationInvitationCanceled(await invitations().cancel(identity, params.invitationId, audit));
    }, { parse: 'none', detail: { 'x-filestor-api-token': {
      mode: 'organization-mutation', operation: 'organization.invitations.cancel', scopes: [CANCEL.scope], permission: CANCEL.permission,
      billing: CANCEL.billing, humanProof: CANCEL.humanProof,
    } satisfies ApiTokenRoutePolicy } });
}

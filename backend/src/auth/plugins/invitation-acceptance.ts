import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import type { organization } from 'better-auth/plugins';
import {
  INVITATION_REFUSED_INDIVIDUAL_CODE, InvitationMembershipError, type InvitationMembershipErrorCode, type InvitationMembershipService,
} from '../../services/invitation-membership.service';
import { presentAcceptedInvitation } from '../../routes/presenters/invitation-acceptance.presenter';

type OrganizationPlugin = ReturnType<typeof organization>;
type OrganizationOptions = NonNullable<Parameters<typeof organization>[0]>;

const STATUS: Record<InvitationMembershipErrorCode, 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT'> = {
  WORKSPACE_DOWNGRADE_PENDING: 'CONFLICT',
  INVITATION_NOT_FOUND: 'BAD_REQUEST',
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: 'FORBIDDEN',
  EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION: 'FORBIDDEN',
  ORGANIZATION_NOT_FOUND: 'BAD_REQUEST',
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: 'FORBIDDEN',
  [INVITATION_REFUSED_INDIVIDUAL_CODE]: 'CONFLICT',
};

/** FIX-9: replace the database step of Better Auth's `accept-invitation`
 *  with `InvitationMembershipService`, keeping the upstream route schema and
 *  session middleware. Better Auth inserts the member outside any lock, so
 *  the plan check could not share a transaction with it. */
export function planCheckedInvitationAcceptance(plugin: OrganizationPlugin, service: InvitationMembershipService): OrganizationPlugin {
  const options: OrganizationOptions = plugin.options ?? {};
  const original = plugin.endpoints.acceptInvitation;
  const endpoint = createAuthEndpoint('/organization/accept-invitation', original.options, async ctx => {
    // The reviewed composition: no teams, acceptance hooks, custom limit or
    // extra invitation/member fields. Anything else needs a design first.
    if (options.teams?.enabled || options.organizationHooks?.beforeAcceptInvitation || options.organizationHooks?.afterAcceptInvitation
      || options.membershipLimit !== undefined || options.requireEmailVerificationOnInvitation === false
      || options.schema?.member?.additionalFields || options.schema?.invitation?.additionalFields) {
      throw APIError.from('SERVICE_UNAVAILABLE', { code: 'INVITATION_ACCEPTANCE_UNAVAILABLE', message: 'Invitation acceptance is unavailable' });
    }
    const current = await getSessionFromCtx(ctx);
    if (!current) throw APIError.fromStatus('UNAUTHORIZED');
    let accepted;
    try {
      accepted = await service.accept({
        invitationId: ctx.body.invitationId, userId: current.user.id, email: current.user.email,
        emailVerified: current.user.emailVerified === true,
      });
    } catch (error) {
      if (error instanceof InvitationMembershipError) {
        throw APIError.from(STATUS[error.code], { code: error.code, message: error.message });
      }
      console.error('invitation acceptance failed', { err: error });
      throw APIError.from('SERVICE_UNAVAILABLE', { code: 'INVITATION_ACCEPTANCE_UNAVAILABLE', message: 'Invitation acceptance is unavailable' });
    }
    // Better Auth's own last step. The membership is committed either way.
    try {
      await ctx.context.internalAdapter.updateSession(current.session.token, { activeOrganizationId: accepted.invitation.organizationId });
    } catch (error) {
      console.error('invitation acceptance: setting the active organization failed', { err: error });
    }
    return ctx.json(presentAcceptedInvitation(accepted));
  });
  return { ...plugin, endpoints: { ...plugin.endpoints, acceptInvitation: endpoint } } as OrganizationPlugin;
}

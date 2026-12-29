import { ac, roles } from '../../permissions';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { organization } from 'better-auth/plugins';
import { SessionOrganizationDeletionError, type SessionOrganizationDeletionService } from '../../services/session-organization-deletion.service';
import { presentDeletedSessionOrganization } from '../../routes/presenters/session-organization-deletion.presenter';

type OrganizationPlugin = ReturnType<typeof organization>;
/** Replace just the DB use case while retaining the upstream route schema and
 * middleware. Never enter Better Auth's separately committed delete steps. */
export function atomicOrganizationDeletion(options: Parameters<typeof organization>[0], service: SessionOrganizationDeletionService | undefined): OrganizationPlugin {
  if (!options) throw new Error("Atomic deletion requires explicit organization options");
  const plugin = organization(options);
  const original = plugin.endpoints.deleteOrganization;
  const endpoint = createAuthEndpoint('/organization/delete', original.options, async ctx => {
    if (options.disableOrganizationDeletion) throw APIError.from('NOT_FOUND', { code: 'ORGANIZATION_DELETION_DISABLED', message: 'Organization deletion is disabled' });
    // Static roles/no deletion hooks are the reviewed composition. A new hook
    // or dynamic role needs a design instead of silently being bypassed.
    if (!service || options.ac !== ac || options.roles !== roles || options.organizationHooks?.beforeDeleteOrganization || options.organizationHooks?.afterDeleteOrganization
      || options.dynamicAccessControl?.enabled || options.schema?.organization?.additionalFields
      || ctx.context.options.secondaryStorage || ctx.context.options.session?.cookieCache?.enabled) {
      throw APIError.from('SERVICE_UNAVAILABLE', { code: 'ORGANIZATION_DELETION_UNAVAILABLE', message: 'Organization deletion is unavailable' });
    }
    const current = await getSessionFromCtx(ctx);
    if (!current) throw APIError.fromStatus('UNAUTHORIZED');
    if (!ctx.body.organizationId) throw APIError.from('BAD_REQUEST', { code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found' });
    try {
      const result = await service.delete({ userId: current.user.id, sessionId: current.session.id, organizationId: ctx.body.organizationId });
      return ctx.json(presentDeletedSessionOrganization(result));
    } catch (error) {
      const code = error instanceof SessionOrganizationDeletionError ? error.code : 'ORGANIZATION_DELETION_UNAVAILABLE';
      const status = code === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : code === 'YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION' ? 'FORBIDDEN'
        : code === 'ORGANIZATION_BILLING_UNVERIFIED' || code === 'ORGANIZATION_NOT_EMPTY' ? 'CONFLICT'
          : code === 'ORGANIZATION_DELETION_UNAVAILABLE' ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST';
      throw APIError.from(status, { code, message: code === 'ORGANIZATION_BILLING_UNVERIFIED'
        ? 'Deletion needs verified evidence that every subscription and paid period has ended' : 'Organization deletion could not be completed' });
    }
  });
  return { ...plugin, endpoints: { ...plugin.endpoints, deleteOrganization: endpoint } } as OrganizationPlugin;
}

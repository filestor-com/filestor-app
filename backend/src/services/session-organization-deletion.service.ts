import { roles } from '@filestor/shared/permissions';
import type { AccountOrganizationRecord, LockedAccountMembership } from './account-organization-ports';
import type { OrganizationDeletionBillingEvidence } from './organization-mutation-ports';
import { recognizedOrganizationRole, validReadIdentity } from './principal-read.service';

export interface SessionOrganizationDeletionIdentity { userId: string; sessionId: string; organizationId: string }
export interface SessionOrganizationDeletionPort {
  members: readonly LockedAccountMembership[];
  organization: AccountOrganizationRecord | null;
  owner: { id: string; banned: boolean | null; banExpires: Date | null } | null;
  session: { id: string; userId: string; expiresAt: Date; impersonatedBy: string | null } | null;
  billingEvidence(): Promise<OrganizationDeletionBillingEvidence>;
  countBlockingDependents(): Promise<number>;
}
export interface SessionOrganizationDeletionUnitOfWork {
  delete(identity: SessionOrganizationDeletionIdentity, decide: (port: SessionOrganizationDeletionPort) => Promise<void>): Promise<void>;
}
export type SessionOrganizationDeletionCode = 'UNAUTHORIZED' | 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION'
  | 'YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION' | 'ORGANIZATION_NOT_FOUND'
  | 'ORGANIZATION_BILLING_UNVERIFIED' | 'ORGANIZATION_NOT_EMPTY' | 'ORGANIZATION_DELETION_UNAVAILABLE';
export class SessionOrganizationDeletionError extends Error {
  constructor(readonly code: SessionOrganizationDeletionCode) { super(code); this.name = 'SessionOrganizationDeletionError'; }
}

export class SessionOrganizationDeletionService {
  constructor(private readonly unitOfWork: SessionOrganizationDeletionUnitOfWork, private readonly now: () => Date = () => new Date()) {}
  async delete(identity: SessionOrganizationDeletionIdentity): Promise<AccountOrganizationRecord> {
    let result: AccountOrganizationRecord | null = null;
    try {
      await this.unitOfWork.delete(identity, async port => {
        const member = port.members.find(row => row.userId === identity.userId && row.organizationId === identity.organizationId);
        if (!member) throw new SessionOrganizationDeletionError('USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION');
        const now = this.now();
        if (!Number.isFinite(now.getTime()) || !port.owner || port.owner.id !== identity.userId || !validReadIdentity(port.owner, now)
          || !port.session || port.session.id !== identity.sessionId || port.session.userId !== identity.userId
          || !(port.session.expiresAt > now) || port.session.impersonatedBy !== null) throw new SessionOrganizationDeletionError('UNAUTHORIZED');
        const canDelete = member.role.split(',').some(value => {
          const role = recognizedOrganizationRole(value);
          return role !== null && roles[role].authorize({ organization: ['delete'] }).success;
        });
        if (!canDelete) throw new SessionOrganizationDeletionError('YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION');
        if (!port.organization || port.organization.id !== identity.organizationId) throw new SessionOrganizationDeletionError('ORGANIZATION_NOT_FOUND');
        if (await port.billingEvidence() !== 'ended') throw new SessionOrganizationDeletionError('ORGANIZATION_BILLING_UNVERIFIED');
        if (await port.countBlockingDependents() !== 0) throw new SessionOrganizationDeletionError('ORGANIZATION_NOT_EMPTY');
        result = port.organization;
      });
      if (!result) throw new SessionOrganizationDeletionError('ORGANIZATION_DELETION_UNAVAILABLE');
      return result;
    } catch (error) {
      throw new SessionOrganizationDeletionError(error instanceof SessionOrganizationDeletionError ? error.code : 'ORGANIZATION_DELETION_UNAVAILABLE');
    }
  }
}

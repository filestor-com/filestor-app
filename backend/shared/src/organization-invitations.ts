/** G/1 bound-organization invitation contracts
 *  (docs/design/api-token-invitations-membership.md §§3–5). Browser-safe: no
 *  server, auth-library or database types. */
import type { OrganizationRole } from "./contracts";

/** The roles an invitation may carry: Filestor's four, one per invitation.
 *  Better Auth's default `member` role and comma-separated lists are refused. */
export const ORGANIZATION_INVITATION_ROLES = Object.freeze(["viewer", "editor", "admin", "owner"] as const satisfies readonly OrganizationRole[]);
export type OrganizationInvitationRole = typeof ORGANIZATION_INVITATION_ROLES[number];
export const isOrganizationInvitationRole = (value: unknown): value is OrganizationInvitationRole =>
  typeof value === "string" && (ORGANIZATION_INVITATION_ROLES as readonly string[]).includes(value);

/** zod 4.3's `z.email()` pattern, which Better Auth's invite-member applies to
 *  the lowercased address (`better-auth/dist/plugins/organization/routes/crud-invites.mjs`). */
export const ORGANIZATION_INVITATION_EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
export const ORGANIZATION_INVITATION_EMAIL_MAX_LENGTH = 254;
/** The stored, compared form: lowercased, as Better Auth stores it. Null when
 *  the address is not one Better Auth would accept or is longer than 254. */
export function organizationInvitationEmail(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > ORGANIZATION_INVITATION_EMAIL_MAX_LENGTH) return null;
  const email = value.toLowerCase();
  return ORGANIZATION_INVITATION_EMAIL_PATTERN.test(email) ? email : null;
}

/** One invitation of the bound organization. `id` is the public accept
 *  capability: null unless the caller's live role may cancel invitations. */
export interface OrganizationInvitationDto {
  id: string | null;
  organizationId: string;
  email: string;
  role: string | null;
  recognizedRole: OrganizationRole | null;
  status: string;
  expiresAt: string;
  createdAt: string;
  inviterId: string;
  /** `pending` and at or past its expiry at the read clock. */
  expired: boolean;
}

export interface OrganizationInvitationListResponse {
  organizationId: string;
  invitations: OrganizationInvitationDto[];
  /** True when every `id` is withheld (the caller may not cancel invitations). */
  idsWithheld: boolean;
  total: number;
  limit: number;
  offset: number;
}

export interface OrganizationInvitationListQuery { limit?: number; offset?: number }

/** The closed create body. */
export interface OrganizationInvitationCreateInput { email: string; role: OrganizationInvitationRole }

export interface OrganizationInvitationCreatedResponse {
  /** `id` is always present here: the new invitation's accept capability. */
  invitation: OrganizationInvitationDto & { id: string };
  /** The invitation committed either way; `failed` means no email went out. */
  emailDelivery: "sent" | "failed";
}

export interface OrganizationInvitationCanceledResponse { invitation: OrganizationInvitationDto & { id: string } }

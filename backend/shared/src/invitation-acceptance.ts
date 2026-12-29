/** SEC-02 invitation acceptance wire contract
 *  (docs/design/security-invitation-acceptance-secret.md), shared by the
 *  backend `POST /api/accept-invitation` route and the frontend wire call. */

export const INVITATION_ACCEPT_PATH = "/api/accept-invitation";

/** The acceptance secret: 32 random bytes, base64url (43 characters). It is
 *  delivered only in the emailed link's `#token=` fragment. */
export const INVITATION_ACCEPTANCE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Request body. `token` is the acceptance secret; the invitation ID alone
 *  is not an accept capability. */
export interface InvitationAcceptRequest {
  readonly invitationId: string;
  readonly token: string;
  readonly username: string;
  readonly password: string;
}

/** Answered `403` for a missing, malformed, wrong, already used or
 *  superseded acceptance secret. */
export const INVITATION_LINK_INVALID = "INVITATION_LINK_INVALID";

export type InvitationAcceptErrorCode = typeof INVITATION_LINK_INVALID;

/** `201` on success (the response also sets the session cookies), otherwise
 *  an error envelope. */
export type InvitationAcceptResponse =
  | { readonly ok: true; readonly organizationName: string; readonly role: string }
  | { readonly error: string; readonly code?: InvitationAcceptErrorCode };

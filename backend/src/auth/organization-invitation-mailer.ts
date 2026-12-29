import type { Auth } from "../auth";
import type { OrganizationInvitationMailerPort } from "../services/organization-invitation-ports";

type InvitationEmailHook = (data: {
  id: string; role: string; email: string;
  organization: { name: string | null };
  inviter: { user: { name: string; email: string | null } };
  invitation: { expiresAt: Date };
}, request?: Request) => Promise<void>;

/** G/1 §4.4 (docs/design/api-token-invitations-membership.md): the token
 *  invitation email is sent by the very `sendInvitationEmail` hook configured
 *  on Better Auth's organization plugin in `auth.ts`, so both paths render and
 *  deliver exactly the same message through the same sender. Only the fields
 *  that hook reads are supplied. A missing hook is a send failure. */
export function createBetterAuthInvitationMailer(auth: Pick<Auth, "options">): OrganizationInvitationMailerPort {
  return {
    async send(message) {
      const plugins = (auth.options as { plugins?: Array<{ id?: string; options?: { sendInvitationEmail?: unknown } }> }).plugins ?? [];
      const hook = plugins.find(plugin => plugin?.id === "organization")?.options?.sendInvitationEmail;
      if (typeof hook !== "function") throw new Error("Organization invitation email is not configured");
      await (hook as InvitationEmailHook)({
        id: message.invitationId, role: message.role, email: message.email,
        organization: { name: message.organizationName },
        inviter: { user: { name: message.inviterName, email: message.inviterEmail } },
        invitation: { expiresAt: message.expiresAt },
      });
    },
  };
}

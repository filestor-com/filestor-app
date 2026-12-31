import { MONTHLY_RATE, TEAM_EXAMPLE } from "@/lib/plan";
import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Billing - Filestor Docs",
};

export default function BillingGuide() {
  return (
    <DocsArticle
      title="Billing"
      description="Check your workspace plan, update a payment method and review transactions."
    >
      <H2 id="billing">Billing</H2>
      <P>
        Owners and admins can manage plan state from <InlineLink href="/settings/billing">Settings → Billing</InlineLink>.
      </P>
      <GuideList>
        <li>New subscriptions cost {MONTHLY_RATE}. Existing subscriptions keep their previous pricing.</li>
        <li>
          Team billing counts the owner and each member. Pending invitations are free.
          {" "}{TEAM_EXAMPLE} When someone joins or leaves, the next invoice reflects
          the portion of the month they spent on the team.
        </li>
        <li>
          Individual is for one person: switching to it needs every other member removed, and while
          it&apos;s active, invitations can&apos;t be sent or accepted. Pending invitations work again
          after a switch back to Team. On per-seat plans, scheduling a downgrade also pauses
          joins. Cancel the downgrade to let people join again.
        </li>
        <li>Choose <UiPath>Update payment method</UiPath> when available. The payment portal returns you to Settings → Billing.</li>
        <li>Review transaction history when invoices, refunds, or charges are available.</li>
        <li>Billing stays open when a subscription needs attention, even while files and notes are blocked.</li>
      </GuideList>

      <H2 id="cancellation">Cancellation</H2>
      <GuideList>
        <li>Choose <UiPath>Cancel subscription</UiPath>, review the dates and confirm with <UiPath>Yes, cancel</UiPath>.</li>
        <li>After cancellation, Billing shows the current cancellation state and available action.</li>
        <li>Access can remain active until the effective end of the plan, depending on the billing state.</li>
        <li>To resume the plan, choose <UiPath>Reactivate Plan</UiPath> when available.</li>
      </GuideList>

      <H2 id="account">Account security</H2>
      <P>
        For passwords and two-factor authentication, open the{" "}
        <InlineLink href="/docs/settings/account#account">Account guide</InlineLink>.
        See also <span id="tokens"><InlineLink href="/docs/settings/api-tokens">API tokens and requests</InlineLink></span>
        {" "}for agent access. Even if billing lapses, you can revoke{" "}
        <InlineLink href="/docs/sharing#public-links">public links</InlineLink> and{" "}
        <InlineLink href="/docs/publishing#published-pages">published pages</InlineLink>.
      </P>
    </DocsArticle>
  );
}

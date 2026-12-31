import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { SUPPORT_EMAIL } from "@/lib/support";

export const metadata = {
  title: "Support - Filestor Docs",
};

export default function SupportGuide() {
  return (
    <DocsArticle
      title="Support"
      description="Submit a request and follow the conversation with Filestor Support."
    >
      <P>
        Choose <UiPath>Support</UiPath> in the account menu or open{" "}
        <InlineLink href="/support">Support</InlineLink>. Sign in before submitting if you want
        to reply, edit or close your ticket. Your tickets are private to your account across workspaces.
      </P>
      <H2 id="submit">Create a ticket</H2>
      <GuideList>
        <li>Choose <UiPath>New Ticket</UiPath>. If you’re signed out, enter your name and email.</li>
        <li>Pick a category, add a short subject and describe what happened.</li>
        <li>Select <UiPath>Choose Files</UiPath> to attach up to five files of 10 MiB each. The total upload limit depends on your installation.</li>
        <li>Choose <UiPath>Submit Ticket</UiPath> and save your case number.</li>
      </GuideList>
      <H2 id="reply">Read and reply</H2>
      <P>
        Expand a ticket under <UiPath>Open</UiPath> or <UiPath>Closed</UiPath> to read replies.
        Choose <UiPath>Attach files</UiPath> to add files, type a message or do both. Select{" "}
        <UiPath>Comment</UiPath> or press Ctrl+Enter. You can still comment on closed tickets.
        Use <UiPath>Edit Ticket</UiPath> or <UiPath>Close Ticket</UiPath> on an open or in-progress ticket.
        Resolved tickets appear under Closed.
      </P>
      <H2 id="guest">Track a guest ticket</H2>
      <P>
        Save the private access token shown when you submit. We also send a confirmation email.
        After submission, the <UiPath>Track a Ticket</UiPath> fields fill in automatically.
        To return while signed out, enter the case number, email and token, then choose{" "}
        <UiPath>Look Up</UiPath>. Expand the ticket to read replies.
        Guest access is read-only. For closed or resolved tickets it expires 30 days after the last update. Signing in with the same
        email does not move the ticket into your account.
      </P>
      <H2 id="include">What to include</H2>
      <GuideList>
        <li>Name the area you were using, such as Notes or Files, and the action you tried.</li>
        <li>Describe what you expected, what happened instead and the approximate time, including your time zone.</li>
        <li>Include the error message and browser name. Remove passwords, tokens, private links and sensitive file details from text and screenshots.</li>
      </GuideList>
      <P>
        If you can’t use the form, email{" "}
        <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink>.
        For common setup, preview and connection problems, see{" "}
        <InlineLink href="/docs/troubleshooting">Troubleshooting</InlineLink>.
      </P>
    </DocsArticle>
  );
}

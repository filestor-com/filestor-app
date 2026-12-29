import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { SUPPORT_EMAIL } from "@/lib/support";

export const metadata = {
  title: "Support - Filestor Docs",
};

export default function SupportGuide() {
  return (
    <DocsArticle
      title="Support"
      description="Contact Filestor support from your email app."
    >
      <P>
        Choose <UiPath>Support</UiPath> in the account menu to start an email. If your
        browser doesn&apos;t open an email app, write to{" "}
        <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink>
        {" "}from your preferred mail service. Review the message and send it there.
      </P>
      <H2 id="include">What to include</H2>
      <GuideList>
        <li>Name the area you were using, such as Notes or Files, and the action you tried.</li>
        <li>Describe what you expected, what happened instead and the approximate time, including your time zone.</li>
        <li>Include the error message and browser name. Remove passwords, tokens, private links and sensitive file details from text and screenshots.</li>
      </GuideList>
      <P>
        For common setup, preview and connection problems, see{" "}
        <InlineLink href="/docs/troubleshooting">Troubleshooting</InlineLink>.
      </P>
    </DocsArticle>
  );
}

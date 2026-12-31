import { DocsArticle, GuideSteps, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Account - Filestor Docs",
};

export default function AccountGuide() {
  return (
    <DocsArticle
      title="Account"
      description="Check your profile and manage sign-in."
    >
      <H2 id="account">Account security</H2>
      <P>
        Open <InlineLink href="/settings/account">Settings → Account</InlineLink>. Check
        your email under <UiPath>Profile</UiPath>. The <InlineLink href="/docs/settings/theme">theme</InlineLink> you select
        applies immediately and stays in this browser.
      </P>
      <H3>Change your password</H3>
      <P>
        Under <UiPath>Change password</UiPath>, enter your current password and type your
        new password twice. Leave <UiPath>Sign out of other devices</UiPath> checked to
        end your other sessions. Choose <UiPath>Update password</UiPath>. If you sign in
        only through Google, manage your password there. If you can&apos;t sign in, see{" "}
        <InlineLink href="/docs/permissions#sessions">Sessions and passwords</InlineLink>.
      </P>
      <H3>Set up two-factor authentication</H3>
      <GuideSteps>
        <li>Choose <UiPath>Enable two-factor</UiPath> and confirm your password if asked.</li>
        <li>Scan the QR code with your authenticator app or enter the secret manually.</li>
        <li>Save the backup codes somewhere safe. Each works once.</li>
        <li>Enter the six-digit code from the app and choose <UiPath>Verify &amp; enable</UiPath>.</li>
      </GuideSteps>
      <P>
        If you need a new set, choose <UiPath>Regenerate backup codes</UiPath>.
        This invalidates the previous set.
      </P>

      <P>
        <span id="tokens">For access by agents and scripts, see the{" "}
          <InlineLink href="/docs/settings/api-tokens">API Tokens guide</InlineLink>.</span>
      </P>
    </DocsArticle>
  );
}

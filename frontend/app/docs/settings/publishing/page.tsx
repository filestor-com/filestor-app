import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Publishing - Filestor Docs",
};

export default function PublishingSettingsGuide() {
  return (
    <DocsArticle
      title="Publishing"
      description="Choose the address and appearance of your published notes and review the pages you have shared."
    >
      <P>
        Every member can open <InlineLink href="/settings/publishing">Settings → Publishing</InlineLink>
        {" "}to manage their publishing profile. To create a public page, editors, admins and
        owners can <InlineLink href="/docs/publishing#publish">publish a note</InlineLink> from R2 or S3.
      </P>
      <H2 id="profile">Set up your site</H2>
      <GuideSteps>
        <li>
          Check <UiPath>Handle</UiPath>. Filestor creates a handle on your first publish.
          To change it, enter the new value and choose <UiPath>Save handle</UiPath>.
        </li>
        <li>
          In <UiPath>Site template</UiPath>, choose a theme, title, accent color, font and
          default color scheme. Leave the title field to save it. Other changes save as you
          make them.
        </li>
        <li>
          To use your own hostname, follow the{" "}
          <InlineLink href="/docs/custom-domains">custom domain setup</InlineLink> and verify the DNS records.
        </li>
      </GuideSteps>
      <H2 id="pages">Review published pages</H2>
      <P>
        Under <UiPath>Published pages</UiPath>, copy the public address or choose{" "}
        <UiPath>Unpublish</UiPath> to take a page down. The original note stays in storage.
        Other members may have published the same note. An owner or admin can check{" "}
        <InlineLink href="/docs/settings/account#public-links">Public links</InlineLink> for other copies.
      </P>
    </DocsArticle>
  );
}

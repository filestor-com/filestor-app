import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Theme - Filestor Docs",
};

export default function ThemeGuide() {
  return (
    <DocsArticle
      title="Theme"
      description="Choose how Filestor looks in your browser or follow your device’s appearance setting."
    >
      <P>
        Open your account menu at the top right and choose <UiPath>Theme</UiPath>.
        The same options appear under <InlineLink href="/settings/account">Settings → Account</InlineLink>.
        Your choice takes effect immediately and is saved in this browser.
      </P>
      <H2 id="choices">Choose a theme</H2>
      <GuideList>
        <li>Choose <UiPath>Light</UiPath> or <UiPath>Dark</UiPath> to keep that appearance even when your device changes modes.</li>
        <li>Choose <UiPath>High contrast</UiPath> for stronger contrast between the text and background.</li>
        <li>Choose <UiPath>System</UiPath> to switch between light and dark with your device. This is the default.</li>
      </GuideList>
      <H2 id="published">Change how published notes look</H2>
      <P>
        The theme here applies to your view of Filestor. To set the appearance readers see
        on public pages, use <InlineLink href="/docs/settings/publishing">Publishing</InlineLink>.
      </P>
    </DocsArticle>
  );
}

import { Code, DocsArticle, GuideList, H2, InlineLink, P } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Troubleshooting - Filestor Docs",
};

export default function TroubleshootingGuide() {
  return (
    <DocsArticle
      title="Troubleshooting"
      description="Use these checks when setup, previews, sharing, publishing, or agent-backed roots do not behave as expected."
    >
      <H2 id="storage">Storage</H2>
      <GuideList>
        <li>Confirm the root credentials still have access to the bucket or path.</li>
        <li>Check endpoint, region, bucket name, and optional prefix for cloud roots.</li>
        <li>For agent roots, confirm the agent is online in <InlineLink href="/settings/storage">Settings → Storage</InlineLink>, or by its status beside the volume under Files in the sidebar.</li>
      </GuideList>

      <H2 id="preview">Preview and download</H2>
      <GuideList>
        <li>If browser previews fail on object storage, look at the root&apos;s CORS chip in Settings → Storage and fix the bucket&apos;s CORS rules at your provider.</li>
        <li>If Office previews fail, conversion support may be unavailable on the backend.</li>
        <li>If version history is empty, versioning may have been enabled after the file was created.</li>
      </GuideList>

      <H2 id="publishing">Publishing</H2>
      <GuideList>
        <li>Publishing works on Markdown notes backed by cloud storage roots.</li>
        <li>
          For custom domains, refresh the status in{" "}
          <InlineLink href="/settings/publishing">Settings → Publishing</InlineLink>, then copy the URL from{" "}
          <InlineLink href="/notes/published-pages">Notes → published pages</InlineLink>.
        </li>
        <li>
          For DNS problems, use <InlineLink href="/docs/custom-domains">Custom domains</InlineLink>.
        </li>
      </GuideList>

      <H2 id="agent">Agent</H2>
      <P>
        Agent logs are usually the quickest path when a root is offline or a file path is rejected.
      </P>
      <GuideList>
        <li>On Linux, check <Code>systemctl --user status filestor-agent</Code>.</li>
        <li>Review logs with <Code>journalctl --user -u filestor-agent -f</Code>.</li>
        <li>Confirm the file path is inside the agent allowed roots.</li>
      </GuideList>
    </DocsArticle>
  );
}

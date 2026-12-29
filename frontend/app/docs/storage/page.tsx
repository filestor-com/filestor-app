import { Code, DocsArticle, GuideList, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Connect storage - Filestor Docs",
};

export default function StorageGuide() {
  return (
    <DocsArticle
      title="Connect storage"
      description="Add R2, S3, or agent-backed roots and verify that previews and downloads can work from the browser."
    >
      <H2 id="storage-roots">Storage roots</H2>
      <P>
        A storage root is a top-level location Filestor can browse. A root can point to object
        storage such as R2 or S3, or to a machine running the Filestor agent.
      </P>

      <H2 id="cloud-storage">Cloud storage</H2>
      <GuideList>
        <li>
          Open <InlineLink href="/settings/storage">Settings → Storage</InlineLink>, or choose{" "}
          <UiPath>+</UiPath> beside Notes, Files, Issues or Board in the sidebar to attach another storage volume.
        </li>
        <li>
          Under <UiPath>Add storage</UiPath>, choose Cloudflare R2 or Amazon S3. Enter a{" "}
          <UiPath>Display name</UiPath> (how the root appears under Files), the bucket, the access key
          ID and secret, and an optional prefix. R2 also needs its S3-compatible endpoint; S3 needs a{" "}
          <UiPath>Region</UiPath> and takes an optional endpoint. Then choose{" "}
          <UiPath>Add storage</UiPath>.
        </li>
        <li>Use a scoped access key with only the bucket permissions Filestor needs.</li>
        <li>
          For browser previews and direct downloads, the bucket&apos;s CORS rules must allow this
          app&apos;s origin for GET. The R2 form shows the policy to add in your R2 settings.
        </li>
      </GuideList>

      <H2 id="agent-storage">Agent storage</H2>
      <GuideList>
        <li>
          Set up a Cloudflare Tunnel on the machine first. Every agent needs one, so its downloads skip
          the Filestor backend (<InlineLink href="/docs/agents/tunnel">tunnel guide</InlineLink>).
        </li>
        <li>In Settings → Storage, choose <UiPath>Local Drive Agent</UiPath> under <UiPath>Add storage</UiPath>, enter a name and the tunnel hostname, and generate an enrollment token.</li>
        <li>Run the installer on the machine that has the files.</li>
        <li>Attach an allowed path as a root after the agent shows as online.</li>
      </GuideList>
      <P>
        The Linux agent guide walks through the full installer path:{" "}
        <InlineLink href="/docs/agents/linux">Install the Filestor agent on Linux</InlineLink>.
      </P>

      <H2 id="checks">Checks</H2>
      <H3>CORS</H3>
      <P>
        Each R2 or S3 root under <UiPath>Connected storage</UiPath> shows a{" "}
        <UiPath>CORS</UiPath> chip: <UiPath>OK</UiPath>, <UiPath>Missing</UiPath> or{" "}
        <UiPath>Unknown</UiPath>. Hover it for the origins Filestor expects. The chip only reports
        what Filestor found; there is nothing to run from it. To fix it, change the bucket&apos;s CORS rules in
        your provider&apos;s settings and reload the page. Agent-backed roots do not use bucket CORS.
      </P>
      <H3>Versioning</H3>
      <P>
        S3 roots can keep native object version history. Cloudflare R2 doesn&apos;t support bucket
        versioning and agent-backed roots have none, so both report versioning as unsupported. In S3,
        suspended versioning keeps existing versions but stops creating new ones.
      </P>
      <P>
        Root paths keep provider prefixes such as <Code>s3://</Code>, <Code>r2://</Code>, or{" "}
        <Code>agent://</Code> internally, but Explorer and the sidebar show them as normal volumes, files and folders.
      </P>
    </DocsArticle>
  );
}

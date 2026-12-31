import { Code, DocsArticle, GuideList, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Custom domains - Filestor Docs",
};

export default function CustomDomainsGuide() {
  return (
    <DocsArticle
      title="Custom domains"
      description="Point a domain you own at Filestor so published notes can use URLs like https://www.example.com/my-note."
    >
      <H2 id="how-it-works">How it works</H2>
      <P>
        Custom domains are configured in Settings → Publishing. Filestor gives you the exact DNS
        records to add, checks ownership with a TXT record, then routes published Markdown notes by
        hostname and slug.
      </P>
      <GuideList>
        <li>Open <InlineLink href="/settings/publishing">Settings → Publishing</InlineLink>.</li>
        <li>Enter the hostname you own, such as <Code>www.example.com</Code>.</li>
        <li>Choose <UiPath>Save domain</UiPath> and copy the DNS values Filestor shows.</li>
      </GuideList>

      <H2 id="dns-records">DNS records</H2>
      <GuideList>
        <li>
          Add the ownership TXT record shown by Filestor. Its name uses the{" "}
          <Code>_filestor.</Code> prefix for your hostname.
        </li>
        <li>
          Add the CNAME record shown by Filestor. The CNAME target must be copied exactly from the
          Publishing page. That box appears only when your Filestor server has a CNAME target
          configured; if it doesn&apos;t, ask the server&apos;s operator.
        </li>
        <li>
          If you are using <Code>www.example.com</Code>, create the CNAME for <Code>www</Code>, not
          the apex domain.
        </li>
        <li>Leave mail records such as MX, SPF, DKIM, and DMARC in place.</li>
      </GuideList>

      <H2 id="verify">Verify</H2>
      <GuideList>
        <li>Wait for DNS propagation.</li>
        <li>Click <UiPath>Verify DNS</UiPath> in Settings → Publishing once the TXT record resolves.</li>
        <li>After the domain is verified, click <UiPath>Refresh status</UiPath> in the CNAME box to check routing and SSL.</li>
        <li>Publish a Markdown note and open the custom-domain URL from <InlineLink href="/notes/published-pages">Notes → published pages</InlineLink>.</li>
      </GuideList>

      <P>
        If the check fails, compare the exact TXT name and value with the current challenge,
        correct the DNS record and retry after it propagates. Timing depends on the DNS provider
        and cached records. Clearing the domain in Publishing stops Filestor from serving the
        page on that host. Its Filestor URL stays available until the page expires or you unpublish it.
      </P>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <H3>Filestor says authentication error</H3>
      <P>
        That points to the Filestor server-side domain provider configuration, not your ownership
        TXT record. The app operator should check the Cloudflare SaaS zone ID, token, and CNAME
        target configuration.
      </P>
      <H3>Cloudflare 1016 Origin DNS error</H3>
      <P>
        Cloudflare could not resolve the CNAME target for the custom hostname. Check that the CNAME
        exists for the exact hostname and that its target is the value Filestor displayed.
      </P>
      <H3>&quot;This page isn&apos;t available&quot; on the custom-domain URL</H3>
      <P>
        Visitors see this page, not a bare 404, when nothing is published at the URL. The domain may
        be verified while routing is not yet active, or the note slug may not match a currently
        published page. Refresh status in Settings → Publishing, then copy the URL again from{" "}
        <InlineLink href="/notes/published-pages">Notes → published pages</InlineLink>.
      </P>
    </DocsArticle>
  );
}

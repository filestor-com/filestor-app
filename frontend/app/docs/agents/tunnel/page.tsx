import { Callout, Code, DocsArticle, GuideList, H2, InlineLink, P, Pre } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Direct downloads via Cloudflare Tunnel - Filestor Docs",
};

export default function TunnelGuide() {
  return (
    <DocsArticle
      title="Direct downloads via Cloudflare Tunnel"
      description="Every Local Drive Agent sends its file downloads through a Cloudflare Tunnel, so the bytes never pass through the Filestor backend."
    >
      <H2 id="why">Why every agent needs one</H2>
      <P>
        Without a tunnel, every agent download flows <Code>agent - Filestor backend - browser</Code>{" "}
        over the agent&apos;s WebSocket connection. With the tunnel, the backend still authorizes the
        download, but it answers with a redirect to a short-lived signed URL, and Cloudflare carries
        the bytes from the agent&apos;s machine to the browser. Backend egress per download drops to
        roughly one HTTP response.
      </P>
      <P>
        Filestor requires a tunnel for every Local Drive Agent: you cannot add an agent without a
        tunnel hostname. R2 and S3 roots are not affected.
      </P>

      <H2 id="prereq">Prerequisites</H2>
      <P>Set up the tunnel before you add the agent in Filestor. You need:</P>
      <GuideList>
        <li>A Cloudflare account with a domain you control (the free tier is fine).</li>
        <li><Code>cloudflared</Code> installed on the agent host.</li>
      </GuideList>

      <H2 id="step-1">1. Create a tunnel on the agent host</H2>
      <Pre>{`cloudflared tunnel login
cloudflared tunnel create filestor-agent`}</Pre>
      <P>
        The create command prints a UUID and writes a credentials JSON file like{" "}
        <Code>~/.cloudflared/&lt;uuid&gt;.json</Code>. Keep it.
      </P>

      <H2 id="step-2">2. Point a hostname at the tunnel</H2>
      <P>
        Pick a hostname under your domain, such as <Code>agent-1.example.com</Code>. It must be a DNS
        name: raw IP addresses, ports and paths are not accepted.
      </P>
      <Pre>cloudflared tunnel route dns filestor-agent agent-1.example.com</Pre>

      <H2 id="step-3">3. Configure cloudflared to forward to the agent</H2>
      <P>Create <Code>~/.cloudflared/config.yml</Code>:</P>
      <Pre>{`tunnel: <uuid-from-step-1>
credentials-file: /home/<you>/.cloudflared/<uuid>.json

ingress:
  - hostname: agent-1.example.com
    service: http://127.0.0.1:8443
  - service: http_status:404`}</Pre>
      <P>
        The agent&apos;s download server listens on <Code>127.0.0.1:8443</Code> by default, on
        loopback only. The public side is reachable solely through cloudflared.
      </P>

      <H2 id="step-4">4. Add the agent in Filestor</H2>
      <P>
        In Filestor: <strong>Settings → Storage → Add storage → Local Drive Agent</strong>. Enter an{" "}
        <strong>Agent name</strong> and the <strong>Cloudflare Tunnel hostname</strong> from step 2,
        then click <strong>Generate enrollment token</strong>.
      </P>
      <P>
        Filestor creates the agent together with its tunnel and a signing key. A blank or invalid
        hostname is refused and no agent is created. The card that appears offers{" "}
        <strong>Download installer</strong> buttons. Each installer has the enrollment token, the
        hostname and the signing key built in.
      </P>

      <H2 id="step-5">5. Run the installer and start cloudflared</H2>
      <P>
        Run the installer on the agent host (see{" "}
        <InlineLink href="/docs/agents/linux">Install the Filestor agent on Linux</InlineLink>). It
        enrolls the agent and runs <Code>filestor-agent configure-tunnel</Code> with your hostname and
        signing key before it installs the service, so there is nothing to paste. It ends by
        reminding you to point cloudflared at <Code>http://127.0.0.1:8443</Code>. Start the tunnel if
        it is not running yet:
      </P>
      <Pre>cloudflared tunnel run filestor-agent</Pre>
      <P>If you installed cloudflared as a service, restart that service instead.</P>

      <H2 id="verify">Verify it works</H2>
      <P>
        In <strong>Enrolled agents</strong>, the agent shows a <strong>Direct downloads</strong>{" "}
        badge. Download a file from the agent root in Filestor. In the browser network panel, the
        request to <Code>/api/files/content?path=...</Code> returns <Code>302</Code> with a Location
        header at your tunnel hostname.
      </P>

      <H2 id="no-tunnel">Agents without a tunnel</H2>
      <P>
        An agent added before the tunnel became required, or one whose tunnel was disabled, shows a{" "}
        <strong>No tunnel</strong> badge. It keeps working, but its downloads stream through the
        Filestor backend. To give it a tunnel:
      </P>
      <GuideList>
        <li>Do steps 1 to 3 on the agent host.</li>
        <li>
          In <strong>Enrolled agents</strong>, click <strong>Tunnel</strong> on the agent, enter the
          hostname, and click <strong>Enable</strong>.
        </li>
        <li>Copy the signing key. It is shown exactly once.</li>
        <li>On the agent host, configure the key and restart the agent:</li>
      </GuideList>
      <Pre>{`filestor-agent configure-tunnel \\
  --hostname agent-1.example.com \\
  --key <paste-key-here>
systemctl --user restart filestor-agent`}</Pre>
      <P>
        The key is stored in <Code>~/.config/filestor-agent/config.json</Code>.
      </P>

      <H2 id="rotate">Rotate the key or change the hostname</H2>
      <P>
        Open <strong>Tunnel</strong> on the agent. <strong>Rotate key</strong> issues a new signing
        key for the same hostname.
      </P>
      <P>To change the hostname, route the new one to the tunnel first:</P>
      <GuideList>
        <li>
          Point it at the tunnel: <Code>cloudflared tunnel route dns filestor-agent agent-2.example.com</Code>.
        </li>
        <li>
          Change the <Code>hostname</Code> of the ingress rule in <Code>~/.cloudflared/config.yml</Code>{" "}
          to the new name and restart cloudflared.
        </li>
        <li>
          In the Tunnel dialog, edit the hostname and click <strong>Update</strong>, which also issues
          a new key.
        </li>
        <li>
          Run <Code>filestor-agent configure-tunnel</Code> with the new hostname and key on the agent
          host and restart the agent.
        </li>
      </GuideList>
      <Callout>
        <strong>Important:</strong> The new key takes effect in Filestor at once, so downloads from
        that agent fail until you run <Code>filestor-agent configure-tunnel</Code> with the new key
        on the agent host and restart the agent. Copy the key before closing the dialog; it is shown
        exactly once.
      </Callout>

      <H2 id="disable">Emergency fallback: disable the tunnel</H2>
      <P>
        <strong>Disable…</strong> in the Tunnel dialog is for emergencies only, for example when the
        tunnel is down or its hostname is no longer under your control. It asks you to confirm
        first. Once disabled:
      </P>
      <GuideList>
        <li>Downloads from the agent stream through the Filestor backend again, so their bandwidth goes back through the backend.</li>
        <li>The agent shows <strong>No tunnel</strong> until you enable a tunnel again, which issues a new key.</li>
        <li>
          The signing key is deleted from Filestor, but not from the agent host. If you suspect the
          key leaked, configure a new key on the host as well, because the agent checks signatures
          with the key in its own config.
        </li>
      </GuideList>

      <H2 id="auth">How auth works</H2>
      <GuideList>
        <li>Filestor authorizes the caller and checks root/path ACLs at <Code>/api/files/content</Code>.</li>
        <li>It mints an HMAC-SHA256 signed URL using the per-agent signing key.</li>
        <li>The signed token carries the authorized root, file path, expiry, and agent ID.</li>
        <li>Cloudflared forwards the request to the agent unchanged.</li>
        <li>The agent verifies the signature and expiry, then confines the file to the signed root within its configured allowed roots.</li>
        <li>Range requests work natively for resumable downloads and video seeking.</li>
      </GuideList>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <GuideList>
        <li>
          <strong>Generate enrollment token says the hostname is invalid.</strong> Enter only the DNS
          name, such as <Code>agent-1.example.com</Code>, without a port or path.
        </li>
        <li>
          <strong>Cloudflare error page.</strong> Cloudflared is not running or does not ingress to{" "}
          <Code>127.0.0.1:8443</Code>.
        </li>
        <li><strong>401 bad signature.</strong> The agent has a different key than Filestor. Rotate the key in the Tunnel dialog and configure it on the agent host.</li>
        <li><strong>401 token expired.</strong> Reload the file viewer and try again.</li>
        <li><strong>403 path not allowed.</strong> Check the signed Filestor root and the agent allowed roots. Symlinks cannot cross into another root.</li>
        <li>
          <strong>Viewer CORS errors.</strong> Direct downloads can work without CORS, but in-app
          previews may need CORS headers from your tunnel hostname.
        </li>
      </GuideList>
    </DocsArticle>
  );
}

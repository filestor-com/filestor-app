import { Callout, Code, DocsArticle, GuideList, H2, H3, InlineLink, P, Pre } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Install the Filestor agent on Linux - Filestor Docs",
};

const UNINSTALL = `systemctl --user disable --now filestor-agent
rm ~/.config/systemd/user/filestor-agent.service
rm ~/.local/bin/filestor-agent ~/.local/bin/filestor-agent.bak
rm -rf ~/.config/filestor-agent`;

const MANUAL = `curl -fsSL -o filestor-agent <url>
echo "<sha256>  filestor-agent" | sha256sum -c -
chmod +x filestor-agent
./filestor-agent enroll \\
  --server <wss-url> --token <token> --allowed-roots ~/Documents
./filestor-agent configure-tunnel \\
  --hostname <tunnel-hostname> --key <signing-key>
./filestor-agent run    # or wire it into systemd yourself`;

export default function LinuxAgentGuide() {
  return (
    <DocsArticle
      title="Install the Filestor agent on Linux"
      description="Get your local files into Filestor in three steps. The installer handles the download, SHA-256 checksum check, enrollment, tunnel setup, and service setup."
    >
      <Callout>
        <strong>Heads up:</strong> when prompted, you may need to enter your <Code>sudo</Code>{" "}
        password once so the agent can survive logout. If you skip it, the agent still works, but
        it stops when you log out.
      </Callout>

      <H2 id="before">Before you start</H2>
      <P>
        Every Local Drive Agent needs a Cloudflare Tunnel, so its file downloads skip the Filestor
        backend. Create the tunnel, point a hostname at it, and configure cloudflared on the Linux
        machine first: steps 1 to 3 of{" "}
        <InlineLink href="/docs/agents/tunnel">Direct downloads via Cloudflare Tunnel</InlineLink>.
        You need the hostname, such as <Code>agent-1.example.com</Code>, in the next step.
      </P>

      <H2 id="step-1">1. Get your install command</H2>
      <P>
        In Filestor: <strong>Settings → Storage → Add storage → Local Drive Agent</strong>. Enter an{" "}
        <strong>Agent name</strong> and the <strong>Cloudflare Tunnel hostname</strong>, then click{" "}
        <strong>Generate enrollment token</strong>. You need to be a workspace owner or admin. A card
        appears with <strong>Download installer</strong> buttons. Click the one for your Linux CPU:
      </P>
      <GuideList>
        <li><strong>Linux (x86_64)</strong> for most Intel and AMD machines.</li>
        <li><strong>Linux (arm64)</strong> for Raspberry Pi 4/5, ARM servers, and AWS Graviton.</li>
      </GuideList>
      <P>You will get a small file named <Code>filestor-agent-install.sh</Code>.</P>

      <H2 id="step-2">2. Run it on your Linux machine</H2>
      <Pre>sh ~/Downloads/filestor-agent-install.sh</Pre>
      <P>The script will, in order:</P>
      <GuideList>
        <li>Download the agent binary into <Code>~/.local/bin/</Code>.</li>
        <li>Verify the SHA-256 hash.</li>
        <li>Enroll automatically with the token baked into the script.</li>
        <li>Configure the Cloudflare Tunnel handoff with the hostname and signing key baked into the script.</li>
        <li>Install a user systemd service that auto-starts on boot and restarts on failure.</li>
        <li>Print logs and status commands, and remind you to point cloudflared at <Code>http://127.0.0.1:8443</Code>.</li>
      </GuideList>
      <P>
        On any modern Linux desktop or server, the agent is now running in the background and you can
        close the terminal. On systems without systemd, the script falls back to running the agent in
        the foreground.
      </P>
      <P>
        The installer does not start cloudflared. Start the tunnel now, or restart your cloudflared
        service if you installed one (step 5 of the{" "}
        <InlineLink href="/docs/agents/tunnel#step-5">tunnel guide</InlineLink>). Until it runs, the
        agent shows as online but downloads from it fail.
      </P>
      <Pre>cloudflared tunnel run filestor-agent</Pre>

      <H2 id="step-3">3. Verify in Filestor</H2>
      <P>
        In <strong>Settings → Storage → Add storage → Local Drive Agent</strong>, under <strong>Enrolled agents</strong>, the agent flips from "Pending enrollment" to{" "}
        <strong>Online</strong> within a second, with a version badge like{" "}
        <Code>v1.2.3 linux/amd64</Code> and a <strong>Direct downloads</strong> badge for its tunnel.
      </P>
      <P>
        Click <strong>Attach as root</strong> on that row, give the root a name, and enter the path
        on your machine, such as <Code>/home/alice/Documents</Code>. It now shows up as a volume under{" "}
        <strong>Files</strong> in the sidebar, with its <strong>Online</strong> or{" "}
        <strong>Offline</strong> status.
      </P>

      <H2 id="connection-loss">Recover after losing the agent connection</H2>
      <P>
        If a file operation stops, check the volume under <strong>Files</strong>.
        An <strong>Offline</strong> agent cannot take new requests. If the agent lost its connection
        during a write, it may already have saved the file. Keep your local copy and check the
        result before repeating the operation.
      </P>
      <GuideList>
        <li>
          Ask the host administrator to check the agent service and network connection.
          Let the same enrolled agent reconnect. Wait for <strong>Online</strong>, then refresh
          the original folder and open a known file to confirm access.
        </li>
        <li>
          Compare any uncertain file with your original by downloading it or checking it on the
          host. Keep matching files. If the destination is missing, upload just that file again.
          If the contents differ, use a new name and check both copies before replacing anything.
        </li>
        <li>
          If listing works but downloads fail, check the{" "}
          <InlineLink href="/docs/agents/tunnel">Cloudflare Tunnel</InlineLink> separately.
          The online indicator tracks the agent connection to Filestor.
        </li>
      </GuideList>
      <P>
        API clients may receive 503 with <Code>AGENT_DISCONNECTED</Code> for an interrupted
        operation. A request made while the agent is already offline can return 503 without
        that code. Avoid automatic write retries.
      </P>

      <H2 id="faq">Common questions</H2>
      <H3>The installer uses <Code>~/Documents</Code> by default. How do I change that?</H3>
      <P>
        Open the downloaded <Code>filestor-agent-install.sh</Code> in any text editor and change{" "}
        <Code>ALLOWED_ROOTS="$HOME/Documents"</Code> near the top to whatever paths you want. Use
        commas for multiple paths.
      </P>

      <H3>How do I check the agent is running?</H3>
      <Pre>{`systemctl --user status filestor-agent
journalctl --user -u filestor-agent -f`}</Pre>

      <H3>How do I uninstall?</H3>
      <Pre>{UNINSTALL}</Pre>
      <P>Then remove the agent from <strong>Settings → Storage → Add storage → Local Drive Agent</strong> in Filestor.</P>

      <H3>The agent shows as Offline after I rebooted.</H3>
      <P>
        Most likely <Code>loginctl enable-linger</Code> was not enabled. That requires{" "}
        <Code>sudo</Code>, and the installer skips it if sudo is not available. Run it once:
      </P>
      <Pre>{`sudo loginctl enable-linger "$USER"
systemctl --user restart filestor-agent`}</Pre>

      <H3>The agent shows a &quot;No tunnel&quot; badge.</H3>
      <P>
        Its downloads stream through the Filestor backend. This happens for an agent added before
        the tunnel was required, or after an admin disabled its tunnel in an emergency. See{" "}
        <InlineLink href="/docs/agents/tunnel#no-tunnel">Agents without a tunnel</InlineLink>.
      </P>

      <H3>The status says "Pending enrollment" forever.</H3>
      <P>
        You generated a token but never ran the installer, or you reused an old token. Generate a
        new token and rerun the installer.
      </P>

      <H2 id="advanced">Advanced: manual install</H2>
      <P>
        If you would rather not run a generated shell script, do its steps yourself. The{" "}
        <strong>Show enrollment token (for advanced setups)</strong> disclosure on the card shows the
        enrollment token. The binary&apos;s URL and SHA-256, the server URL, and the tunnel hostname
        and signing key are all in the downloaded installer: open it in a text editor and copy them
        from there. To get a new signing key instead, choose <strong>Tunnel</strong> on the
        agent&apos;s row, then <strong>Rotate key</strong>: the dialog shows the new key once, with the{" "}
        <Code>filestor-agent configure-tunnel</Code> command that gives it to the agent.
      </P>
      <Pre>{MANUAL}</Pre>
      <P>
        Agent flags: <Code>--server</Code>, <Code>--token</Code>, <Code>--allowed-roots</Code>,{" "}
        <Code>--config</Code>, <Code>--update-interval</Code>. The config file lives at{" "}
        <Code>~/.config/filestor-agent/config.json</Code> with mode 0600. <Code>--server</Code> must
        be a <Code>wss://</Code> URL; the agent refuses <Code>ws://</Code> except to{" "}
        <Code>localhost</Code> or a loopback address, and won&apos;t start from a config that names one.
      </P>
    </DocsArticle>
  );
}

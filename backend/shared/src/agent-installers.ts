/** One entry of `GET /api/agents/installers` (FIX-3): the newest stable
 *  agent release for one os/arch — what a generated enrollment installer
 *  downloads and checks. Fields are served exactly as the release stores
 *  them. Since FIX-76 it is the whole signed release envelope (channel,
 *  mandatory and the Ed25519 signature too), so the browser verifies the
 *  signature against the operator's release key before offering it. */
export type AgentInstallerRelease = {
  os: string;
  arch: string;
  version: string;
  channel: string;
  url: string;
  sha256: string;
  mandatory: boolean;
  ed25519Signature: string;
};

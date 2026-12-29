// Enrollment installer scripts (FIX-71, docs/design/fix-71-installer-script-quoting.md).
// Every value the server or the configuration supplies is data: the POSIX
// script assigns each one to a single-quoted variable and the Windows script
// to a quoted `set` whose `%` signs are doubled, and both scripts read only
// those variables afterwards. PowerShell reads the release URL from an
// environment variable, never from its own source text. A value the scripts
// could not carry as data (a control character, or `"` in a Windows value),
// and a version, checksum or tunnel hostname outside the shape the server
// enforces, refuses the installer instead of producing one.
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";

export type PlatformKey = "linux-amd64" | "linux-arm64" | "darwin-amd64" | "darwin-arm64" | "windows-amd64";

export const PLATFORM_LABELS: Record<PlatformKey, string> = {
  "linux-amd64": "Linux (x86_64)",
  "linux-arm64": "Linux (arm64)",
  "darwin-amd64": "macOS (Intel)",
  "darwin-arm64": "macOS (Apple Silicon)",
  "windows-amd64": "Windows (x86_64)",
};

/** What an installer carries: the release, plus the enrollment values. */
export interface InstallerValues {
  release: AgentInstallerRelease;
  token: string;
  server: string;
  tunnelHostname: string;
  tunnelKey: string;
}

/** Thrown instead of producing a script that could not carry a value as data. */
export class InstallerValueError extends Error {
  constructor(readonly field: string) {
    super(`The installer can't be generated: the ${field} contains characters an installer script can't carry safely.`);
    this.name = "InstallerValueError";
  }
}

/** C0 and C1 controls, including newlines (U+0000–U+001F, U+007F–U+009F). */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

function fields(values: InstallerValues): [string, string][] {
  const { release } = values;
  return [
    ["release version", release.version],
    ["release URL", release.url],
    ["release checksum", release.sha256],
    ["server URL", values.server],
    ["enrollment token", values.token],
    ["tunnel hostname", values.tunnelHostname],
    ["tunnel key", values.tunnelKey],
  ];
}

/** Values the scripts print unquoted, so they keep the shape the server
 *  already enforces for them: a semver version, a hex SHA-256 and a DNS name. */
const EXACT_SHAPES: Record<string, RegExp> = {
  "release version": /^[0-9A-Za-z.+-]{1,64}$/,
  "release checksum": /^[0-9A-Fa-f]{64}$/,
  "tunnel hostname": /^[A-Za-z0-9.-]{1,253}$/,
};

function refuseUnsafe(values: InstallerValues, forbidden: RegExp): void {
  for (const [field, value] of fields(values)) {
    if (typeof value !== "string" || value === "" || forbidden.test(value)) throw new InstallerValueError(field);
    const shape = EXACT_SHAPES[field];
    if (shape && !shape.test(value)) throw new InstallerValueError(field);
  }
}

/** A POSIX shell word that is exactly `value`: single quotes take every
 *  character literally, and each `'` becomes `'\''`. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A cmd.exe `set "NAME=value"` line. Inside the quotes `&|<>^` are literal;
 *  `%` is doubled so a batch file keeps it; `"` and controls were refused. */
function batchSet(name: string, value: string): string {
  return `set "${name}=${value.replace(/%/g, "%%")}"`;
}

export function installerFilename(platform: PlatformKey): string {
  if (platform.startsWith("windows")) return "filestor-agent-install.bat";
  if (platform.startsWith("darwin")) return "filestor-agent-install.command";
  return "filestor-agent-install.sh";
}

function platformLabel(release: AgentInstallerRelease): string {
  return PLATFORM_LABELS[`${release.os}-${release.arch}` as PlatformKey] ?? "agent";
}

export function posixInstaller(values: InstallerValues): string {
  refuseUnsafe(values, CONTROL);
  const { release } = values;
  // The script:
  //  1. Downloads the binary beside ~/.local/bin/filestor-agent, refuses it
  //     unless its sha256 is the signed one (no hash tool also refuses), and
  //     only then moves it into place.
  //  2. Enrolls (one-shot token → long-lived secret in ~/.config/...).
  //  3. Installs an OS-appropriate service manager unit so the agent starts
  //     on boot and restarts on failure:
  //       Linux  → user systemd unit at ~/.config/systemd/user/, enable-now.
  //       macOS  → launchd plist at ~/Library/LaunchAgents/, bootstrap+kickstart.
  //     If neither systemd nor launchd is available, falls back to running
  //     the agent in the foreground (the user manages it themselves).
  return `#!/bin/sh
# Filestor agent installer — ${platformLabel(release)}
# Auto-generated; do not edit. Token is single-use.
set -e

AGENT_VERSION=${shellQuote(release.version)}
RELEASE_URL=${shellQuote(release.url)}
EXPECTED_SHA256=${shellQuote(release.sha256)}
SERVER_URL=${shellQuote(values.server)}
ENROLL_TOKEN=${shellQuote(values.token)}
TUNNEL_HOSTNAME=${shellQuote(values.tunnelHostname)}
TUNNEL_KEY=${shellQuote(values.tunnelKey)}

INSTALL_DIR="$HOME/.local/bin"
ALLOWED_ROOTS="$HOME/Documents"
BINARY="$INSTALL_DIR/filestor-agent"

DOWNLOAD="$BINARY.download"

mkdir -p "$INSTALL_DIR"

echo "[1/5] Downloading filestor-agent v$AGENT_VERSION..."
rm -f "$DOWNLOAD"
curl -fsSL -o "$DOWNLOAD" "$RELEASE_URL"

# The browser verified the release signature, which covers this checksum
# (FIX-76); nothing runs unless the download matches it.
echo "[2/5] Verifying checksum..."
HASH=""
if command -v shasum >/dev/null 2>&1; then
  HASH=$(shasum -a 256 "$DOWNLOAD" | awk '{print $1}')
elif command -v sha256sum >/dev/null 2>&1; then
  HASH=$(sha256sum "$DOWNLOAD" | awk '{print $1}')
else
  echo "Neither shasum nor sha256sum is installed, so the download can't be verified — refusing to install" >&2
  rm -f "$DOWNLOAD"
  exit 1
fi
if [ "$HASH" != "$EXPECTED_SHA256" ]; then
  echo "sha256 mismatch — refusing to install" >&2
  rm -f "$DOWNLOAD"
  exit 1
fi
chmod +x "$DOWNLOAD"
mv -f "$DOWNLOAD" "$BINARY"

echo "[3/5] Enrolling..."
"$BINARY" enroll \\
  --server "$SERVER_URL" \\
  --token "$ENROLL_TOKEN" \\
  --allowed-roots "$ALLOWED_ROOTS"

echo "[4/5] Configuring Cloudflare Tunnel handoff..."
"$BINARY" configure-tunnel \\
  --hostname "$TUNNEL_HOSTNAME" \\
  --key "$TUNNEL_KEY"

echo "[5/5] Installing as a background service..."

OS=$(uname -s)

if [ "$OS" = "Linux" ] && command -v systemctl >/dev/null 2>&1; then
  UNIT_DIR="$HOME/.config/systemd/user"
  UNIT="$UNIT_DIR/filestor-agent.service"
  mkdir -p "$UNIT_DIR"
  cat > "$UNIT" <<UNIT_EOF
[Unit]
Description=Filestor agent
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
ExecStart=$BINARY run
Restart=on-failure
RestartSec=10
ProtectSystem=strict
ReadWritePaths=%h
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=default.target
UNIT_EOF

  # enable-linger keeps the agent running after logout. Requires root.
  # If sudo isn't available or the user declines, the agent still runs
  # while they're logged in — just print a note.
  if command -v sudo >/dev/null 2>&1; then
    sudo loginctl enable-linger "$USER" 2>/dev/null \\
      || echo "  (note: 'loginctl enable-linger' failed; agent will only run while you're logged in)"
  fi

  systemctl --user daemon-reload
  systemctl --user enable --now filestor-agent.service

  echo ""
  echo "✓ Filestor agent installed and running as a systemd user service."
  echo "  Status: systemctl --user status filestor-agent"
  echo "  Logs:   journalctl --user -u filestor-agent -f"
  echo ""
  echo "Final step: point cloudflared at http://127.0.0.1:8443 with hostname"
  echo "$TUNNEL_HOSTNAME (see /docs/agents/tunnel)."
  exit 0
fi

if [ "$OS" = "Darwin" ]; then
  PLIST_DIR="$HOME/Library/LaunchAgents"
  PLIST="$PLIST_DIR/com.filestor.agent.plist"
  mkdir -p "$PLIST_DIR"
  cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.filestor.agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>$BINARY</string>
    <string>run</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/filestor-agent.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/filestor-agent.log</string>
</dict>
</plist>
PLIST_EOF

  UID_NUM=$(id -u)
  launchctl bootout "gui/$UID_NUM/com.filestor.agent" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$PLIST"
  launchctl kickstart -k "gui/$UID_NUM/com.filestor.agent"

  echo ""
  echo "✓ Filestor agent installed and running as a launchd user agent."
  echo "  Logs: tail -f ~/Library/Logs/filestor-agent.log"
  echo ""
  echo "Final step: point cloudflared at http://127.0.0.1:8443 with hostname"
  echo "$TUNNEL_HOSTNAME (see /docs/agents/tunnel)."
  exit 0
fi

echo ""
echo "Could not detect systemd or launchd; running the agent in the foreground."
echo "Leave this window open. To stop the agent press Ctrl+C."
echo ""
exec "$BINARY" run
`;
}

export function windowsInstaller(values: InstallerValues): string {
  // cmd.exe has no way to escape `"` inside a quoted argument.
  refuseUnsafe(values, /[\u0000-\u001f\u007f-\u009f"]/u);
  const { release } = values;
  return `@echo off
REM Filestor agent installer - ${platformLabel(release)}
REM Auto-generated; do not edit. Token is single-use.

${batchSet("AGENT_VERSION", release.version)}
${batchSet("FILESTOR_RELEASE_URL", release.url)}
${batchSet("EXPECTED_SHA256", release.sha256)}
${batchSet("SERVER_URL", values.server)}
${batchSet("ENROLL_TOKEN", values.token)}
${batchSet("TUNNEL_HOSTNAME", values.tunnelHostname)}
${batchSet("TUNNEL_KEY", values.tunnelKey)}

set "INSTALL_DIR=%LOCALAPPDATA%\\Filestor"
set "ALLOWED_ROOTS=%USERPROFILE%\\Documents"

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"

echo Downloading filestor-agent v%AGENT_VERSION%...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "Invoke-WebRequest -Uri $env:FILESTOR_RELEASE_URL -OutFile (Join-Path $env:INSTALL_DIR 'filestor-agent.exe')"

echo Verifying checksum...
set "ACTUAL_HASH="
for /f "delims=" %%H in ('powershell -NoProfile -Command ^
  "(Get-FileHash (Join-Path $env:INSTALL_DIR 'filestor-agent.exe') -Algorithm SHA256).Hash.ToLower()"') do set "ACTUAL_HASH=%%H"
if /i not "%ACTUAL_HASH%"=="%EXPECTED_SHA256%" (
  echo sha256 mismatch — refusing to install 1>&2
  del "%INSTALL_DIR%\\filestor-agent.exe"
  pause
  exit /b 1
)

echo Enrolling...
"%INSTALL_DIR%\\filestor-agent.exe" enroll --server "%SERVER_URL%" --token "%ENROLL_TOKEN%" --allowed-roots "%ALLOWED_ROOTS%"

echo Configuring Cloudflare Tunnel handoff...
"%INSTALL_DIR%\\filestor-agent.exe" configure-tunnel --hostname "%TUNNEL_HOSTNAME%" --key "%TUNNEL_KEY%"

echo.
echo Filestor agent installed and enrolled.
echo Final step: point cloudflared at http://127.0.0.1:8443 with hostname
echo %TUNNEL_HOSTNAME% (see /docs/agents/tunnel).
echo.
echo Starting agent in the foreground. Close this window to stop the agent,
echo or use Task Scheduler to run it on boot.
echo.

"%INSTALL_DIR%\\filestor-agent.exe" run
`;
}

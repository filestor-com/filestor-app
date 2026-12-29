#!/usr/bin/env bash
# Build the six agent binaries for one release in agent/dist.
# filestor-agent-<os>-<arch>, with .exe on Windows. Every binary carries the
# release version and trusts every key in agent/release-public-keys.txt.
#
# Usage: scripts/agent-release-build.sh <version>
set -euo pipefail

version="${1:-}"
# The strict release form the agent and the backend accept: no leading v,
# no build metadata (agent/README.md#cutting-a-release).
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "agent-release-build: version must be MAJOR.MINOR.PATCH[-PRERELEASE], got '$version'" >&2
  exit 2
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
agent="$root/agent"
keys="$(grep -v '^[[:space:]]*\(#\|$\)' "$agent/release-public-keys.txt" | tr -d '[:blank:]' | paste -sd, -)"
if [[ -z "$keys" ]]; then
  echo "agent-release-build: agent/release-public-keys.txt lists no key" >&2
  exit 1
fi

rm -rf "$agent/dist"
mkdir -p "$agent/dist"
ldflags="-s -w -X main.Version=$version -X github.com/sungkim11/filestor-agent/internal/updater.publicKeyBase64=$keys"
for target in darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64 windows/arm64; do
  os="${target%/*}"
  arch="${target#*/}"
  out="$agent/dist/filestor-agent-$os-$arch"
  [[ "$os" == windows ]] && out="$out.exe"
  echo "building $(basename "$out")"
  (cd "$agent" && CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" go build -trimpath -ldflags "$ldflags" -o "$out" ./cmd/filestor-agent)
done

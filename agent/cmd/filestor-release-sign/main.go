// filestor-release-sign has three commands:
//
//   - keygen generates an ed25519 keypair, prints the public key (paste it
//     into the agent build's -ldflags) and saves the private key for
//     release signing.
//   - sign, given a binary, a private key file and the release's metadata
//     (version, os, arch, channel, url, mandatory), prints the SHA-256 and
//     the base64 ed25519 signature over the canonical release envelope
//     (SEC-18, docs/design/security-agent-release-envelope.md) to paste
//     into the Filestor admin UI when publishing the release. Every
//     metadata value must be published exactly as signed; agents refuse a
//     release whose manifest differs.
//   - manifest signs all six binaries of a release build and writes the
//     manifest Settings → Admin imports (FIX-86, manifest.go).
//
// Keep the private key out of source control. Recommend: store in a
// password-protected secret manager (1Password, AWS Secrets Manager, etc.)
// and only fetch on the CI release job.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/sungkim11/filestor-agent/internal/updater"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "keygen":
		keygen(os.Args[2:])
	case "sign":
		sign(os.Args[2:])
	case "manifest":
		manifestCommand(os.Args[2:])
	default:
		usage()
		os.Exit(2)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, `filestor-release-sign keygen --out <private-key-file>
filestor-release-sign sign --key <private-key-file> --in <binary> \
    --version <semver> --os <linux|darwin|windows> --arch <amd64|arm64> \
    --url <https-url> [--channel stable] [--mandatory]
filestor-release-sign manifest (--key-env <VAR> | --key <private-key-file>) \
    --public-keys <file> --dist <dir> --version <semver> \
    --base-url <https-url> --out <manifest.json> [--channel stable] [--mandatory]`)
}

func keygen(args []string) {
	fs := flag.NewFlagSet("keygen", flag.ExitOnError)
	out := fs.String("out", "", "path to write the private key (base64)")
	_ = fs.Parse(args)
	if *out == "" {
		usage()
		os.Exit(2)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		fmt.Fprintln(os.Stderr, "keygen failed:", err)
		os.Exit(1)
	}
	if err := os.WriteFile(*out, []byte(base64.StdEncoding.EncodeToString(priv)), 0o600); err != nil {
		fmt.Fprintln(os.Stderr, "write private key:", err)
		os.Exit(1)
	}
	fmt.Println("Public key (use in agent build -ldflags):")
	fmt.Println(base64.StdEncoding.EncodeToString(pub))
	fmt.Println()
	fmt.Println("Private key saved to:", *out)
	fmt.Println("KEEP THIS SECRET — anyone with it can push updates to your fleet.")
}

func sign(args []string) {
	fs := flag.NewFlagSet("sign", flag.ExitOnError)
	keyPath := fs.String("key", "", "path to ed25519 private key (base64)")
	in := fs.String("in", "", "path to binary to sign")
	version := fs.String("version", "", "release version, MAJOR.MINOR.PATCH[-PRERELEASE] (no leading v)")
	goos := fs.String("os", "", "target OS: linux, darwin or windows")
	arch := fs.String("arch", "", "target architecture: amd64 or arm64")
	channel := fs.String("channel", "stable", "release channel")
	url := fs.String("url", "", "https:// URL the binary is served from")
	mandatory := fs.Bool("mandatory", false, "publish as a mandatory release")
	_ = fs.Parse(args)
	if *keyPath == "" || *in == "" || *version == "" || *goos == "" || *arch == "" || *url == "" {
		usage()
		os.Exit(2)
	}
	keyB64, err := os.ReadFile(*keyPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "read key:", err)
		os.Exit(1)
	}
	keyBytes, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(keyB64)))
	if err != nil || len(keyBytes) != ed25519.PrivateKeySize {
		fmt.Fprintln(os.Stderr, "invalid private key")
		os.Exit(1)
	}

	env, sig, err := signRelease(ed25519.PrivateKey(keyBytes), *in, updater.ReleaseEnvelope{
		Version:   *version,
		OS:        *goos,
		Arch:      *arch,
		Channel:   *channel,
		URL:       *url,
		Mandatory: *mandatory,
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, "sign:", err)
		os.Exit(1)
	}

	fmt.Println("Signed release envelope:")
	fmt.Print(indent(string(env.Canonical())))
	fmt.Println()
	fmt.Println("Publish with exactly these values:")
	fmt.Println("  version:", env.Version)
	fmt.Println("  os:", env.OS)
	fmt.Println("  arch:", env.Arch)
	fmt.Println("  channel:", env.Channel)
	fmt.Println("  url:", env.URL)
	fmt.Println("  mandatory:", env.Mandatory)
	fmt.Println("sha256:", env.Sha256)
	fmt.Println("ed25519Signature:", base64.StdEncoding.EncodeToString(sig))
}

// signRelease hashes the binary at path into env.Sha256 and signs the
// canonical envelope. The channel is trimmed the way the backend stores it
// (effectiveReleaseChannel), and the metadata must pass the backend's
// publish rules (publish.go), so every signed envelope can be published.
func signRelease(priv ed25519.PrivateKey, path string, env updater.ReleaseEnvelope) (updater.ReleaseEnvelope, []byte, error) {
	env.Channel = updater.TrimLikeBackend(env.Channel)
	// The backend's publish rules first, so an unpublishable release fails
	// before the binary is hashed; Sign then applies the envelope's own.
	if err := publishableError(env); err != nil {
		return env, nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return env, nil, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return env, nil, fmt.Errorf("hash: %w", err)
	}
	env.Sha256 = hex.EncodeToString(h.Sum(nil))
	sig, err := env.Sign(priv)
	if err != nil {
		return env, nil, err
	}
	return env, sig, nil
}

func indent(s string) string {
	lines := strings.SplitAfter(s, "\n")
	var b strings.Builder
	for _, l := range lines {
		if l != "" {
			b.WriteString("  " + l)
		}
	}
	return b.String()
}

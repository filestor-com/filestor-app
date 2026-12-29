package main

// "manifest" signs a complete agent release, the six binaries one build
// produces, and writes the manifest the admin page imports (FIX-86,
// docs/design/fix-86-agent-release-automation.md). Each row is the signed
// release envelope with its signature: exactly a publish body without release
// notes, and exactly what an agent and the enrollment card verify.

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/sungkim11/filestor-agent/internal/updater"
)

// ManifestFormat names the manifest layout; bump it for any change.
const ManifestFormat = "filestor-agent-release-manifest-v1"

// releaseTarget is one binary of a release.
type releaseTarget struct{ OS, Arch string }

// releaseTargets is every binary a release ships, in manifest order.
var releaseTargets = []releaseTarget{
	{"darwin", "amd64"}, {"darwin", "arm64"},
	{"linux", "amd64"}, {"linux", "arm64"},
	{"windows", "amd64"}, {"windows", "arm64"},
}

// binaryName is the file name of a target's binary in the build output and
// in the release URL.
func binaryName(t releaseTarget) string {
	name := "filestor-agent-" + t.OS + "-" + t.Arch
	if t.OS == "windows" {
		name += ".exe"
	}
	return name
}

// Manifest is the file the workflow writes and the admin page imports.
type Manifest struct {
	Format   string         `json:"format"`
	Releases []ManifestItem `json:"releases"`
}

// ManifestItem is one signed release, with the publish body's field names.
type ManifestItem struct {
	Version          string `json:"version"`
	OS               string `json:"os"`
	Arch             string `json:"arch"`
	Channel          string `json:"channel"`
	URL              string `json:"url"`
	Sha256           string `json:"sha256"`
	Mandatory        bool   `json:"mandatory"`
	Ed25519Signature string `json:"ed25519Signature"`
}

// manifestOptions are the release's shared metadata.
type manifestOptions struct {
	Version   string
	Channel   string
	Mandatory bool
	// BaseURL is the directory URL the binaries are served from; each URL is
	// BaseURL + "/" + the binary's name.
	BaseURL string
}

func manifestCommand(args []string) {
	fs := flag.NewFlagSet("manifest", flag.ExitOnError)
	keyEnv := fs.String("key-env", "", "environment variable holding the ed25519 private key (base64)")
	keyPath := fs.String("key", "", "path to the ed25519 private key (base64), instead of --key-env")
	publicKeys := fs.String("public-keys", "", "file of the release public keys, one per line")
	dist := fs.String("dist", "", "directory holding the six binaries")
	version := fs.String("version", "", "release version, MAJOR.MINOR.PATCH[-PRERELEASE] (no leading v)")
	channel := fs.String("channel", "stable", "release channel")
	baseURL := fs.String("base-url", "", "https:// directory URL the binaries are served from")
	mandatory := fs.Bool("mandatory", false, "publish as a mandatory release")
	out := fs.String("out", "", "path to write the manifest")
	_ = fs.Parse(args)
	if (*keyEnv == "") == (*keyPath == "") || *publicKeys == "" || *dist == "" || *version == "" || *baseURL == "" || *out == "" {
		usage()
		os.Exit(2)
	}
	priv, err := readPrivateKey(*keyEnv, *keyPath)
	if err != nil {
		fail(err)
	}
	keysFile, err := os.ReadFile(*publicKeys)
	if err != nil {
		fail(fmt.Errorf("read public keys: %w", err))
	}
	trusted, err := parseReleasePublicKeys(keysFile)
	if err != nil {
		fail(err)
	}
	manifest, err := buildManifest(priv, trusted, *dist, manifestOptions{
		Version: *version, Channel: *channel, Mandatory: *mandatory, BaseURL: *baseURL,
	})
	if err != nil {
		fail(err)
	}
	body, err := encodeManifest(manifest)
	if err != nil {
		fail(err)
	}
	if err := os.WriteFile(*out, body, 0o644); err != nil {
		fail(fmt.Errorf("write manifest: %w", err))
	}
	fmt.Printf("Signed %d binaries of %s (%s); manifest written to %s\n", len(manifest.Releases), *version, manifest.Releases[0].Channel, *out)
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "manifest:", err)
	os.Exit(1)
}

// readPrivateKey reads the base64 private key from the named environment
// variable or from a file. The variable is the workflow's path: the key never
// touches the runner's disk.
func readPrivateKey(envName, path string) (ed25519.PrivateKey, error) {
	var raw string
	if envName != "" {
		raw = os.Getenv(envName)
		if raw == "" {
			return nil, fmt.Errorf("environment variable %s is empty", envName)
		}
	} else {
		b, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("read key: %w", err)
		}
		raw = string(b)
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(raw))
	if err != nil || len(key) != ed25519.PrivateKeySize {
		return nil, errors.New("invalid private key")
	}
	return ed25519.PrivateKey(key), nil
}

// parseReleasePublicKeys reads agent/release-public-keys.txt: one base64
// Ed25519 public key per line; blank lines and "#" comments are ignored.
func parseReleasePublicKeys(file []byte) ([]ed25519.PublicKey, error) {
	var keys []ed25519.PublicKey
	for _, line := range strings.Split(string(file), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, err := base64.StdEncoding.DecodeString(line)
		if err != nil || len(key) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("invalid release public key %q", line)
		}
		keys = append(keys, ed25519.PublicKey(key))
	}
	if len(keys) == 0 {
		return nil, errors.New("no release public keys")
	}
	return keys, nil
}

// buildManifest signs every binary of a release in dist. It refuses a key
// whose public half isn't trusted (a release signed with it would be refused
// by every agent and by the enrollment card) and a dist directory that is not
// exactly the six binaries.
func buildManifest(priv ed25519.PrivateKey, trusted []ed25519.PublicKey, dist string, opts manifestOptions) (Manifest, error) {
	public := priv.Public().(ed25519.PublicKey)
	known := false
	for _, k := range trusted {
		if bytes.Equal(k, public) {
			known = true
		}
	}
	if !known {
		return Manifest{}, errors.New("the signing key's public half is not in the release public keys")
	}
	if err := checkDist(dist); err != nil {
		return Manifest{}, err
	}
	base := strings.TrimSuffix(opts.BaseURL, "/")
	manifest := Manifest{Format: ManifestFormat}
	for _, target := range releaseTargets {
		name := binaryName(target)
		env, sig, err := signRelease(priv, filepath.Join(dist, name), updater.ReleaseEnvelope{
			Version: opts.Version, OS: target.OS, Arch: target.Arch, Channel: opts.Channel,
			URL: base + "/" + name, Mandatory: opts.Mandatory,
		})
		if err != nil {
			return Manifest{}, fmt.Errorf("%s: %w", name, err)
		}
		manifest.Releases = append(manifest.Releases, ManifestItem{
			Version: env.Version, OS: env.OS, Arch: env.Arch, Channel: env.Channel, URL: env.URL,
			Sha256: env.Sha256, Mandatory: env.Mandatory, Ed25519Signature: base64.StdEncoding.EncodeToString(sig),
		})
	}
	return manifest, nil
}

// checkDist refuses a build output that is not exactly the six binaries, each
// a regular file (a manifest from an earlier run may sit beside them).
func checkDist(dist string) error {
	entries, err := os.ReadDir(dist)
	if err != nil {
		return fmt.Errorf("read dist: %w", err)
	}
	want := map[string]bool{}
	for _, t := range releaseTargets {
		want[binaryName(t)] = true
	}
	var extra []string
	for _, e := range entries {
		if e.Name() == "manifest.json" {
			continue
		}
		if !want[e.Name()] || !e.Type().IsRegular() {
			extra = append(extra, e.Name())
			continue
		}
		delete(want, e.Name())
	}
	if len(extra) > 0 {
		sort.Strings(extra)
		return fmt.Errorf("unexpected files in %s: %s", dist, strings.Join(extra, ", "))
	}
	if len(want) > 0 {
		var missing []string
		for name := range want {
			missing = append(missing, name)
		}
		sort.Strings(missing)
		return fmt.Errorf("missing binaries in %s: %s", dist, strings.Join(missing, ", "))
	}
	return nil
}

// encodeManifest is the manifest file: indented JSON with a final newline,
// without HTML escaping, so each URL reads exactly as it was signed.
func encodeManifest(m Manifest) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(m); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

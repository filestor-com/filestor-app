// Package updater fetches signed agent releases from the Filestor backend
// and atomically replaces the running binary, then re-execs into it.
//
// Security model
//   - Each release is described by a canonical envelope (version, OS, arch,
//     channel, URL, binary SHA-256, mandatory flag — envelope.go) signed with
//     an ed25519 key controlled by the operator. The public key is baked into
//     the agent binary at build time via
//     -ldflags "-X .../updater.publicKeyBase64=..." so a malicious server
//     cannot push a binary, or relabel one, in a way the operator did not
//     sign.
//   - The envelope is verified against the manifest and the agent's own
//     OS, arch and pinned channel before anything is downloaded, and the
//     release version must be strictly newer than the running version, so
//     an old signed release cannot be replayed as a downgrade.
//   - The update channel and auto-update setting are the agent's own
//     (Options.Channel / Options.AutoUpdate, from its config — design §7):
//     manifests are requested for the pinned channel, a manifest or release
//     for any other channel is refused, and a non-mandatory release is
//     applied only when the agent's own auto-update is on. The server never
//     supplies or overrides either value.
//   - The downloaded bytes must hash to the signed SHA-256.
//   - The agent re-validates that the URL is HTTPS regardless of what the
//     server says, and the download client refuses any redirect to a
//     non-HTTPS URL (see downloadClient).
//   - The download client connects only to public IP addresses, checked on
//     the dialed address of every hop, so a manifest cannot aim the agent at
//     services on its own network (egress.go).
package updater

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/sungkim11/filestor-agent/internal/agentapi"
)

// publicKeyBase64 is overridden at build time with -ldflags.
// Multiple keys may be comma-separated to support key rotation: the agent
// accepts a release whose signature verifies against ANY of the listed keys,
// letting an operator ship a transitional agent build that trusts both the
// old and new signing key before retiring the old one. If unset, the
// updater refuses to apply any release.
var publicKeyBase64 = ""

func parsePublicKeys() ([]ed25519.PublicKey, error) {
	if publicKeyBase64 == "" {
		return nil, errors.New("no publishing key baked into this binary")
	}
	parts := strings.Split(publicKeyBase64, ",")
	keys := make([]ed25519.PublicKey, 0, len(parts))
	for _, raw := range parts {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		b, err := base64.StdEncoding.DecodeString(raw)
		if err != nil || len(b) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("invalid publishing key: %q", raw)
		}
		keys = append(keys, ed25519.PublicKey(b))
	}
	if len(keys) == 0 {
		return nil, errors.New("no valid publishing keys")
	}
	return keys, nil
}

func verifyAny(keys []ed25519.PublicKey, data, sig []byte) bool {
	for _, k := range keys {
		if ed25519.Verify(k, data, sig) {
			return true
		}
	}
	return false
}

const (
	defaultInterval = time.Hour
	jitterRange     = 5 * time.Minute
	maxBinarySize   = 256 * 1024 * 1024 // 256 MB safety cap
)

// serverClient sends the credential-bearing manifest and ack requests. It
// refuses every redirect, so X-Agent-Secret is only sent to the configured
// server (see package agentapi).
var serverClient = agentapi.NewClient(nil)

type Manifest struct {
	HasUpdate bool     `json:"hasUpdate"`
	Channel   string   `json:"channel"`
	Release   *Release `json:"release,omitempty"`
}

type Release struct {
	Version          string `json:"version"`
	URL              string `json:"url"`
	Sha256           string `json:"sha256"`
	Ed25519Signature string `json:"ed25519Signature"`
	Mandatory        bool   `json:"mandatory"`
	ReleaseNotes     string `json:"releaseNotes,omitempty"`
}

type Options struct {
	ServerHTTP     string // e.g. https://app.filestor.com
	AgentID        string
	AgentSecret    string
	CurrentVersion string
	// Channel is the update channel pinned in the agent's own config (SEC-18b).
	// Manifests are requested for it, and a release signed for any other
	// channel is refused.
	Channel string
	// AutoUpdate is the agent's own auto-update setting. When false only a
	// release whose signed envelope is mandatory is applied. The server has
	// no say in either value.
	AutoUpdate bool
	Interval   time.Duration // default 1h
	Logger     func(format string, args ...any)
}

// Run blocks until ctx is cancelled, checking for updates on a schedule.
// On a successful update it does not return — it execs into the new binary.
func Run(ctx context.Context, opts Options) error {
	if opts.Logger == nil {
		opts.Logger = func(format string, args ...any) { fmt.Printf(format+"\n", args...) }
	}
	interval := opts.Interval
	if interval <= 0 {
		interval = defaultInterval
	}

	// Stagger the first check by 30s-2m so a fleet reboot doesn't thunder the
	// release server.
	initialDelay := 30*time.Second + time.Duration(rand.Int63n(int64(90*time.Second)))
	timer := time.NewTimer(initialDelay)
	defer timer.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
		}

		if err := checkOnce(ctx, opts); err != nil {
			opts.Logger("update check failed: %v", err)
		}
		// Jittered next-tick.
		next := interval + time.Duration(rand.Int63n(int64(jitterRange*2))) - jitterRange
		if next < time.Minute {
			next = time.Minute
		}
		timer.Reset(next)
	}
}

func checkOnce(ctx context.Context, opts Options) error {
	manifest, err := fetchManifest(ctx, opts)
	if err != nil {
		return fmt.Errorf("fetch manifest: %w", err)
	}
	if !manifest.HasUpdate || manifest.Release == nil {
		return nil
	}
	// The channel and the auto-update decision are the agent's own
	// (SEC-18b): a manifest for another channel is refused outright, and the
	// release's signed envelope must name the pinned channel (verifyRelease).
	if manifest.Channel != opts.Channel {
		return fmt.Errorf("manifest is for channel %q but this agent is pinned to %q", manifest.Channel, opts.Channel)
	}
	if !opts.AutoUpdate && !manifest.Release.Mandatory {
		opts.Logger("update available (%s) but auto-update is off in this agent's config", manifest.Release.Version)
		return nil
	}
	opts.Logger("applying update to v%s", manifest.Release.Version)
	if err := applyUpdateFn(ctx, opts, *manifest.Release); err != nil {
		return fmt.Errorf("apply update: %w", err)
	}
	// applyUpdate should not return on success — it execs the new binary.
	return errors.New("apply update returned without re-exec")
}

func fetchManifest(ctx context.Context, opts Options) (*Manifest, error) {
	q := url.Values{}
	q.Set("os", runtime.GOOS)
	q.Set("arch", runtime.GOARCH)
	q.Set("channel", opts.Channel)
	q.Set("currentVersion", opts.CurrentVersion)

	u := strings.TrimRight(opts.ServerHTTP, "/") + "/api/agent-releases/latest?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return nil, err
	}
	// Credentials go in headers, not the URL — query strings get logged by
	// CDNs and reverse proxies; headers usually don't.
	req.Header.Set("X-Agent-Id", opts.AgentID)
	req.Header.Set("X-Agent-Secret", opts.AgentSecret)

	resp, err := serverClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("status %d: %s", resp.StatusCode, agentapi.ErrorBody(resp.Body))
	}
	var m Manifest
	if err := agentapi.DecodeJSON(resp.Body, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

// applyUpdateFn is applyUpdate; tests replace it to observe the decision
// without replacing the test binary.
var applyUpdateFn = applyUpdate

// applyUpdate verifies, downloads and installs rel, then re-execs. The
// release must be signed for the agent's pinned channel (opts.Channel); a
// mandatory flag only counts because it is inside that signature.
func applyUpdate(ctx context.Context, opts Options, rel Release) error {
	pubKeys, err := parsePublicKeys()
	if err != nil {
		return err
	}

	if !strings.HasPrefix(rel.URL, "https://") {
		return errors.New("release URL is not https://")
	}

	// Download to a sibling temp file so the rename is atomic on the same FS.
	exePath, err := os.Executable()
	if err != nil {
		return fmt.Errorf("locate self: %w", err)
	}
	exePath, err = filepath.EvalSymlinks(exePath)
	if err != nil {
		return fmt.Errorf("resolve self: %w", err)
	}
	dir := filepath.Dir(exePath)
	tmpPath := filepath.Join(dir, fmt.Sprintf(".filestor-agent.new-%d", time.Now().UnixNano()))
	bakPath := exePath + ".bak"

	target := releaseTarget{
		currentVersion: opts.CurrentVersion,
		channel:        opts.Channel,
		os:             runtime.GOOS,
		arch:           runtime.GOARCH,
	}
	if err := downloadAndVerify(ctx, target, rel, tmpPath, pubKeys); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}

	// Atomic-swap. On Windows rename-over-running-EXE fails, so we move the
	// current binary out of the way first and let the OS clean it up next boot.
	if runtime.GOOS == "windows" {
		_ = os.Remove(bakPath)
		if err := os.Rename(exePath, bakPath); err != nil {
			return fmt.Errorf("rename old: %w", err)
		}
		if err := os.Rename(tmpPath, exePath); err != nil {
			// Best-effort recover.
			_ = os.Rename(bakPath, exePath)
			return fmt.Errorf("rename new: %w", err)
		}
		// Re-launch then exit; in-process exec is unreliable on Windows.
		if err := relaunchWindows(exePath); err != nil {
			return fmt.Errorf("relaunch: %w", err)
		}
		os.Exit(0)
	}

	// POSIX: keep the previous binary as `.bak` so an operator can manually
	// roll back if the new agent fails to start. We don't auto-rollback (the
	// `syscall.Exec` below replaces our process, so there's no parent left
	// to detect a startup crash) — but the previous binary stays on disk
	// alongside the new one. Cleared on the next successful update cycle.
	_ = os.Remove(bakPath)
	if err := os.Link(exePath, bakPath); err != nil && !os.IsExist(err) {
		// Hard-link failure (e.g. cross-FS, FS doesn't support links) — fall
		// back to copying. Best-effort; if we can't keep a .bak we still
		// proceed with the update.
		_ = copyFile(exePath, bakPath)
	}

	if err := os.Rename(tmpPath, exePath); err != nil {
		return fmt.Errorf("rename new: %w", err)
	}
	// Ack back to the server before we vanish.
	_ = ack(ctx, opts, rel.Version)

	args := append([]string(nil), os.Args...)
	args[0] = exePath
	env := os.Environ()
	if err := syscall.Exec(exePath, args, env); err != nil {
		return fmt.Errorf("syscall.Exec: %w", err)
	}
	return nil // unreachable
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// maxDownloadHops is Go's default redirect bound made explicit: a download
// makes at most 10 requests (the first plus nine redirects), and the request
// that would be the 11th hop is refused. The error text matches Go's default
// policy (defaultCheckRedirect).
const maxDownloadHops = 10

// downloadClient fetches release binaries. Its transport refuses to
// connect to any non-public address and bounds every phase of the download
// with a timeout (egress.go, SEC-19); its CheckRedirect allows only HTTPS
// redirect targets within maxDownloadHops (decision 27).
var downloadClient = newDownloadClient(downloadClientOptions{})

// checkDownloadRedirect lets an update download follow same-host and
// cross-host redirects (GitHub release assets redirect to another host), but
// only to https:// targets and within maxDownloadHops. The first hop's
// scheme is checked separately in applyUpdate. The sha256 and ed25519 checks
// still bind the downloaded bytes whatever host finally serves them.
func checkDownloadRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= maxDownloadHops {
		return fmt.Errorf("stopped after %d redirects", maxDownloadHops)
	}
	if req.URL.Scheme != "https" {
		return fmt.Errorf("refusing redirect to non-https URL (scheme %q)", req.URL.Scheme)
	}
	return nil
}

// releaseTarget is what the agent knows independently of the release it is
// offered: its own version, OS and architecture, plus the channel the
// manifest says it is on. The signed envelope must name exactly this target.
type releaseTarget struct {
	currentVersion string
	channel        string
	os             string
	arch           string
}

// verifyRelease checks, before any network access, that rel is strictly
// newer than the running version and that its signed envelope covers every
// manifest field the agent acts on. It returns the verified envelope.
func verifyRelease(pubKeys []ed25519.PublicKey, target releaseTarget, rel Release) (ReleaseEnvelope, error) {
	cmp, ok := compareSemver(rel.Version, target.currentVersion)
	if !ok {
		return ReleaseEnvelope{}, fmt.Errorf("cannot order release version %q against running version %q (both must be MAJOR.MINOR.PATCH[-PRERELEASE])", rel.Version, target.currentVersion)
	}
	// A development build (no -X main.Version) has no release to protect
	// against rolling back to, so it accepts any signed release — including
	// one numbered DevelopmentVersion itself, which is publishable.
	if cmp <= 0 && target.currentVersion != DevelopmentVersion {
		return ReleaseEnvelope{}, fmt.Errorf("refusing release %s: not newer than running version %s", rel.Version, target.currentVersion)
	}
	env := ReleaseEnvelope{
		Version:   rel.Version,
		OS:        target.os,
		Arch:      target.arch,
		Channel:   target.channel,
		URL:       rel.URL,
		Sha256:    rel.Sha256,
		Mandatory: rel.Mandatory,
	}
	sig, err := decodeBase64Loose(rel.Ed25519Signature)
	if err != nil {
		return ReleaseEnvelope{}, fmt.Errorf("decode signature: %w", err)
	}
	if err := verifyEnvelope(pubKeys, env, sig); err != nil {
		return ReleaseEnvelope{}, err
	}
	return env, nil
}

// downloadAndVerify verifies rel's signed envelope for target, then
// downloads the binary to dest and checks it hashes to the signed SHA-256.
// Nothing is fetched for a release that fails verification.
func downloadAndVerify(ctx context.Context, target releaseTarget, rel Release, dest string, pubKeys []ed25519.PublicKey) error {
	env, err := verifyRelease(pubKeys, target, rel)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "GET", env.URL, nil)
	if err != nil {
		return err
	}
	resp, err := downloadClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("download status %d", resp.StatusCode)
	}

	out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o700)
	if err != nil {
		return err
	}
	hasher := sha256.New()
	written, err := io.Copy(io.MultiWriter(out, hasher), io.LimitReader(resp.Body, maxBinarySize+1))
	_ = out.Close()
	if err != nil {
		return err
	}
	if written > maxBinarySize {
		return errors.New("binary exceeds size cap")
	}

	// The signed SHA-256 binds the bytes to the verified envelope.
	actualHash := hex.EncodeToString(hasher.Sum(nil))
	if actualHash != env.Sha256 {
		return fmt.Errorf("sha256 mismatch: expected %s got %s", env.Sha256, actualHash)
	}
	return nil
}

func decodeBase64Loose(s string) ([]byte, error) {
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.RawStdEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.URLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return nil, errors.New("unrecognised base64 encoding")
}

func ack(ctx context.Context, opts Options, version string) error {
	body, _ := json.Marshal(map[string]string{"version": version})
	req, err := http.NewRequestWithContext(ctx, "POST",
		strings.TrimRight(opts.ServerHTTP, "/")+"/api/agent-releases/ack",
		strings.NewReader(string(body)),
	)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Agent-Id", opts.AgentID)
	req.Header.Set("X-Agent-Secret", opts.AgentSecret)
	resp, err := serverClient.Do(req)
	if err != nil {
		return err
	}
	resp.Body.Close()
	return nil
}

func relaunchWindows(exe string) error {
	cmd := exec.Command(exe, os.Args[1:]...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Start()
}

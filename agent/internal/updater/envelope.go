package updater

// Signed release envelope (SEC-18, docs/design/security-agent-release-envelope.md).
//
// The operator's Ed25519 key signs a canonical description of a release —
// its version, target OS and architecture, channel, download URL, binary
// SHA-256 and mandatory flag — not the raw binary bytes. The SHA-256 binds
// the bytes; the rest binds what the manifest says about them, so a server
// that controls the manifest can neither relabel an old signed binary as a
// newer (or mandatory, or other-platform, or other-channel) release nor
// point the agent at a URL the operator did not sign. Combined with the
// agent's refusal of any version that is not newer than its own, a replayed
// old envelope cannot downgrade the agent.

import (
	"crypto/ed25519"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// DevelopmentVersion is the version of an agent built without
// -X main.Version. It is the lowest semver version there is (a single
// numeric prerelease identifier 0), so the server offers a development
// build every newer release, and verifyRelease exempts it from the
// rollback floor so it can self-update to any signed release, including
// one numbered 0.0.0-0.
const DevelopmentVersion = "0.0.0-0"

// envelopeDomain separates release envelopes from anything else the
// operator's key might ever sign. Bump the suffix for any format change.
const envelopeDomain = "filestor-agent-release-v1"

// ReleaseEnvelope is the signed description of one release artifact.
type ReleaseEnvelope struct {
	Version   string
	OS        string
	Arch      string
	Channel   string
	URL       string
	Sha256    string // lowercase hex
	Mandatory bool
}

var (
	envelopeSemver = regexp.MustCompile(`^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$`)
	envelopeSha256 = regexp.MustCompile(`^[0-9a-f]{64}$`)
	envelopeOS     = map[string]bool{"linux": true, "darwin": true, "windows": true}
	envelopeArch   = map[string]bool{"amd64": true, "arm64": true}
)

// Validate rejects an envelope whose fields could not have come from an
// accepted release publish (backend/src/utils/agent-release-input.ts), and
// in particular any field containing a line break, which would make the
// canonical form ambiguous.
func (e ReleaseEnvelope) Validate() error {
	switch {
	case !envelopeSemver.MatchString(e.Version):
		return fmt.Errorf("release version %q is not semver", e.Version)
	case !envelopeOS[e.OS]:
		return fmt.Errorf("release os %q is not supported", e.OS)
	case !envelopeArch[e.Arch]:
		return fmt.Errorf("release arch %q is not supported", e.Arch)
	case ValidateChannel(e.Channel) != nil:
		return fmt.Errorf("release channel %q is invalid", e.Channel)
	case e.URL == "" || len(e.URL) > 512 || hasControl(e.URL) || strings.ContainsAny(e.URL, " \t"):
		return fmt.Errorf("release url %q is invalid", e.URL)
	case !envelopeSha256.MatchString(e.Sha256):
		return errors.New("release sha256 must be 64 lowercase hex characters")
	}
	return nil
}

// TrimLikeBackend trims s exactly as ECMAScript's String.prototype.trim
// does — the backend stores a release channel as `(channel || "stable").trim()`
// (effectiveReleaseChannel). That set is WhiteSpace (TAB, VT, FF, SP, NBSP,
// ZWNBSP U+FEFF and every Zs) plus LineTerminator (LF, CR, U+2028,
// U+2029); unlike Go's strings.TrimSpace it includes U+FEFF and excludes
// U+0085.
func TrimLikeBackend(s string) string {
	return strings.TrimFunc(s, func(r rune) bool {
		switch r {
		case '\t', '\n', '\v', '\f', '\r', ' ', 0xA0, 0xFEFF, 0x2028, 0x2029:
			return true
		}
		return unicode.Is(unicode.Zs, r)
	})
}

// ValidateChannel accepts a channel exactly as the backend stores one:
// 1-64 bytes, no control characters, already trimmed (TrimLikeBackend).
func ValidateChannel(channel string) error {
	if channel == "" || len(channel) > 64 || hasControl(channel) || TrimLikeBackend(channel) != channel {
		return fmt.Errorf("channel %q must be 1-64 bytes, trimmed, without control characters", channel)
	}
	return nil
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || (r >= 0x7f && r <= 0x9f) {
			return true
		}
	}
	return false
}

// Canonical returns the exact bytes the operator's key signs: the domain
// line, then one key=value line per field in fixed order, each terminated
// by "\n". Validate must pass first.
func (e ReleaseEnvelope) Canonical() []byte {
	var b strings.Builder
	b.WriteString(envelopeDomain + "\n")
	b.WriteString("version=" + e.Version + "\n")
	b.WriteString("os=" + e.OS + "\n")
	b.WriteString("arch=" + e.Arch + "\n")
	b.WriteString("channel=" + e.Channel + "\n")
	b.WriteString("url=" + e.URL + "\n")
	b.WriteString("sha256=" + e.Sha256 + "\n")
	b.WriteString("mandatory=" + strconv.FormatBool(e.Mandatory) + "\n")
	return []byte(b.String())
}

// Sign returns the Ed25519 signature over the canonical envelope.
func (e ReleaseEnvelope) Sign(priv ed25519.PrivateKey) ([]byte, error) {
	if err := e.Validate(); err != nil {
		return nil, err
	}
	return ed25519.Sign(priv, e.Canonical()), nil
}

// verifyEnvelope checks sig over the canonical envelope against any of keys.
func verifyEnvelope(keys []ed25519.PublicKey, e ReleaseEnvelope, sig []byte) error {
	if err := e.Validate(); err != nil {
		return err
	}
	if !verifyAny(keys, e.Canonical(), sig) {
		return errors.New("ed25519 release-envelope signature verification failed")
	}
	return nil
}

// compareSemver orders versions exactly as @filestor/shared/semver's
// compareSemver does for the strict release form (MAJOR.MINOR.PATCH with an
// optional prerelease, no build metadata). The shared vectors in
// testdata/semver-order-vectors.json keep the two in step. ok is false when
// either side is not strict semver.
func compareSemver(a, b string) (cmp int, ok bool) {
	pa, okA := parseSemver(a)
	pb, okB := parseSemver(b)
	if !okA || !okB {
		return 0, false
	}
	for i := 0; i < 3; i++ {
		if pa.core[i] != pb.core[i] {
			if pa.core[i] < pb.core[i] {
				return -1, true
			}
			return 1, true
		}
	}
	if len(pa.pre) == 0 || len(pb.pre) == 0 {
		switch {
		case len(pa.pre) == len(pb.pre):
			return 0, true
		case len(pa.pre) == 0:
			return 1, true
		default:
			return -1, true
		}
	}
	for i := 0; i < len(pa.pre) && i < len(pb.pre); i++ {
		x, y := pa.pre[i], pb.pre[i]
		if x == y {
			continue
		}
		xn, xNum := numericIdentifier(x)
		yn, yNum := numericIdentifier(y)
		switch {
		case xNum && yNum:
			if xn < yn {
				return -1, true
			}
			return 1, true
		case xNum:
			return -1, true
		case yNum:
			return 1, true
		case x < y:
			return -1, true
		default:
			return 1, true
		}
	}
	switch {
	case len(pa.pre) < len(pb.pre):
		return -1, true
	case len(pa.pre) > len(pb.pre):
		return 1, true
	}
	return 0, true
}

type semver struct {
	core [3]uint64
	pre  []string
}

func parseSemver(v string) (semver, bool) {
	if !envelopeSemver.MatchString(v) {
		return semver{}, false
	}
	core, pre, _ := strings.Cut(v, "-")
	parts := strings.Split(core, ".")
	var out semver
	for i, p := range parts {
		n, err := strconv.ParseUint(p, 10, 64)
		if err != nil {
			return semver{}, false
		}
		out.core[i] = n
	}
	if pre != "" {
		out.pre = strings.Split(pre, ".")
	}
	return out, true
}

// numericIdentifier reports whether s is all digits (the shared comparator's
// /^\d+$/), with its value.
func numericIdentifier(s string) (uint64, bool) {
	if s == "" {
		return 0, false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, false
		}
	}
	n, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, false
	}
	return n, true
}

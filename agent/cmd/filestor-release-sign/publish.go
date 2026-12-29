package main

// Publish-input mirror for the signing tool. The backend refuses a release
// whose fields fail backend/src/utils/agent-release-input.ts
// (releaseInputError); signing such a release would hand the operator an
// envelope that cannot be published. These checks mirror the rules the
// envelope's own Validate does not already cover: the release-URL grammar
// (K/1 decisions 22 and 32 — the shared vectors in
// internal/updater/testdata/release-url-vectors.json pin the agreement) and
// the safe semver numeric identifiers (decision 26).

import (
	"errors"
	"regexp"
	"strconv"
	"strings"

	"github.com/sungkim11/filestor-agent/internal/updater"
)

var (
	releaseURLGrammar = regexp.MustCompile(`^https://([A-Za-z0-9.-]+)(?::([1-9][0-9]{0,4}))?((?:/(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?)$`)
	ldhLabel          = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)
	ipv4Octet         = regexp.MustCompile(`^(?:0|[1-9][0-9]{0,2})$`)
	allDigits         = regexp.MustCompile(`^[0-9]+$`)
	safeNumeric       = regexp.MustCompile(`^(?:0|[1-9][0-9]{0,14})$`)
	endsInNumber      = regexp.MustCompile(`^(?:[0-9]+|0[xX][0-9A-Fa-f]*)$`)
)

const (
	maxReleaseVersionChars = 64
	maxReleaseURLBytes     = 512
	maxReleaseChannelBytes = 64
)

// publishableError reports why the backend would refuse to publish env, or
// nil. env.Channel must already be trimmed.
func publishableError(env updater.ReleaseEnvelope) error {
	// The version grammar is ASCII, so bytes are the backend's characters.
	if len(env.Version) > maxReleaseVersionChars {
		return errors.New("version must be at most 64 characters")
	}
	if !safeSemverIdentifiers(env.Version) {
		return errors.New("version numbers must have at most 15 digits and no leading zeros")
	}
	if len(env.Channel) < 1 || len(env.Channel) > maxReleaseChannelBytes {
		return errors.New("channel must be 1-64 bytes without control characters")
	}
	if !validReleaseURL(env.URL) {
		return errors.New("url must be https:// with a plain host, an optional port without leading zeros, and a path of unreserved characters or %HH escapes")
	}
	return nil
}

// safeSemverIdentifiers: every core number and every all-digit prerelease
// identifier is 0 or 1-15 digits without a leading zero.
func safeSemverIdentifiers(v string) bool {
	core, pre, _ := strings.Cut(v, "-")
	parts := strings.Split(core, ".")
	if pre != "" {
		for _, id := range strings.Split(pre, ".") {
			if allDigits.MatchString(id) {
				parts = append(parts, id)
			}
		}
	}
	for _, p := range parts {
		if !safeNumeric.MatchString(p) {
			return false
		}
	}
	return true
}

// validReleaseURL mirrors parseReleaseUrl: the grammar, a canonical IPv4
// literal or an LDH DNS name (whose last label is not all digits), and a
// port of at most 65535. The grammar admits no character either the WHATWG
// or the Go URL parser would re-encode, so the two agree on what remains.
func validReleaseURL(raw string) bool {
	if len(raw) > maxReleaseURLBytes {
		return false
	}
	m := releaseURLGrammar.FindStringSubmatch(raw)
	if m == nil {
		return false
	}
	host, port := m[1], m[2]
	if port != "" {
		if n, err := strconv.Atoi(port); err != nil || n > 65535 {
			return false
		}
	}
	return validReleaseHost(host)
}

func validReleaseHost(host string) bool {
	if parts := strings.Split(host, "."); len(parts) == 4 {
		ipv4 := true
		for _, p := range parts {
			n, err := strconv.Atoi(p)
			if !ipv4Octet.MatchString(p) || err != nil || n > 255 {
				ipv4 = false
				break
			}
		}
		if ipv4 {
			return true
		}
	}
	name := strings.TrimSuffix(host, ".")
	if name == "" || len(name) > 253 {
		return false
	}
	labels := strings.Split(name, ".")
	for _, l := range labels {
		if !ldhLabel.MatchString(l) {
			return false
		}
	}
	// WHATWG's "ends in a number" check: a last label of digits or 0x-hex
	// makes the host an IPv4 address, which the parse then rewrites or
	// refuses, so the backend refuses it too.
	return !endsInNumber.MatchString(labels[len(labels)-1])
}

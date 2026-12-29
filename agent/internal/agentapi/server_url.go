package agentapi

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
)

// ErrInsecureServer is wrapped by the error ParseServerURL returns for a
// server URL that would carry agent credentials or file data unencrypted.
var ErrInsecureServer = errors.New("the Filestor server URL must use wss:// (ws:// is allowed only for a loopback host such as localhost or 127.0.0.1)")

// ParseServerURL checks the configured --server URL before anything is sent
// to it (FIX-73, docs/design/fix-73-agent-require-tls.md). Every request that
// carries a credential, and the WebSocket that carries file bytes, is derived
// from this URL: wss:// becomes https:// for enrollment, the ticket, and the
// update manifest and ack. So the URL must be wss://, or ws:// to a loopback
// host for local development, where the traffic never leaves the machine.
// It also refuses userinfo, a query or fragment, and a missing host, none of
// which a backend URL has.
func ParseServerURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil {
		// url.Error quotes the raw URL, which may hold userinfo; keep only
		// the reason.
		var parseErr *url.Error
		if errors.As(err, &parseErr) {
			err = parseErr.Err
		}
		return nil, fmt.Errorf("invalid server URL: %w", err)
	}
	if u.Host == "" || u.Hostname() == "" {
		return nil, fmt.Errorf("invalid server URL %q: missing host", redacted(u))
	}
	if u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" {
		return nil, fmt.Errorf("invalid server URL %q: it must not carry credentials, a query or a fragment", redacted(u))
	}
	switch strings.ToLower(u.Scheme) {
	case "wss":
		return u, nil
	case "ws":
		if isLoopbackHost(u.Hostname()) {
			return u, nil
		}
	}
	return nil, fmt.Errorf("%w; got %q", ErrInsecureServer, redacted(u))
}

// isLoopbackHost is "localhost" or a loopback IP literal. Other names are
// not resolved: a name that resolves to loopback today can resolve elsewhere
// tomorrow.
func isLoopbackHost(host string) bool {
	if strings.EqualFold(strings.TrimSuffix(host, "."), "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// redacted is the URL for an error message, without userinfo, query or
// fragment.
func redacted(u *url.URL) string {
	c := *u
	c.User = nil
	c.RawQuery = ""
	c.ForceQuery = false
	c.Fragment = ""
	c.RawFragment = ""
	return c.String()
}

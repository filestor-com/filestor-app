package updater

// Release-download egress policy (SEC-19, docs/design/security-agent-update-egress.md).
//
// The release URL and every redirect come from the update manifest, which a
// compromised backend controls. The signature check only runs after the
// bytes arrive, so without a destination policy the fleet can be pointed at
// HTTPS services inside each customer network. The download client therefore
// refuses, at connect time, any non-public IP address: the check runs in the
// dialer's Control hook on the address actually being connected to, so it
// covers the first hop, every redirect hop and any DNS answer (including a
// rebinding one) alike.

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

const (
	downloadDialTimeout           = 30 * time.Second
	downloadTLSHandshakeTimeout   = 15 * time.Second
	downloadResponseHeaderTimeout = 30 * time.Second
	downloadIdleConnTimeout       = 90 * time.Second
	// downloadOverallTimeout bounds a whole download, body included. It is
	// sized for maxBinarySize (256 MB) over a slow (~1.5 Mbit/s) link.
	downloadOverallTimeout = 30 * time.Minute
)

// errDisallowedDestination marks a refusal by the egress policy.
var errDisallowedDestination = errors.New("refusing to download from a non-public address")

// nonPublicPrefixes lists the special-purpose ranges netip's predicates do
// not cover (RFC 6890 and the IANA special-purpose registries). Loopback,
// private (RFC 1918, fc00::/7), link-local, multicast and unspecified are
// handled by the netip predicates in checkPublicAddr.
var nonPublicPrefixes = func() []netip.Prefix {
	raw := []string{
		"0.0.0.0/8",       // "this network"
		"100.64.0.0/10",   // CGNAT shared address space
		"192.0.0.0/24",    // IETF protocol assignments
		"192.0.2.0/24",    // TEST-NET-1
		"192.88.99.0/24",  // deprecated 6to4 relay anycast
		"198.18.0.0/15",   // benchmarking
		"198.51.100.0/24", // TEST-NET-2
		"203.0.113.0/24",  // TEST-NET-3
		"240.0.0.0/4",     // reserved, includes 255.255.255.255
		"100::/64",        // discard-only
		"2001::/23",       // IETF protocol assignments (incl. Teredo 2001::/32)
		"2001:db8::/32",   // documentation
		"fec0::/10",       // deprecated site-local
		"3fff::/20",       // documentation (RFC 9637)
		"5f00::/16",       // SRv6 SIDs
	}
	out := make([]netip.Prefix, 0, len(raw))
	for _, r := range raw {
		out = append(out, netip.MustParsePrefix(r))
	}
	return out
}()

var (
	nat64Prefix      = netip.MustParsePrefix("64:ff9b::/96")
	nat64LocalPrefix = netip.MustParsePrefix("64:ff9b:1::/48")
	sixToFourPrefix  = netip.MustParsePrefix("2002::/16")
	// globalUnicastV6 is the only IPv6 block IANA allocates for global
	// unicast; everything outside it is reserved or special-purpose.
	globalUnicastV6 = netip.MustParsePrefix("2000::/3")
)

// checkPublicAddr returns nil when addr is a globally routable unicast
// address and errDisallowedDestination otherwise. IPv6 forms that embed an
// IPv4 address (v4-mapped, NAT64, 6to4) are judged by the embedded address.
func checkPublicAddr(addr netip.Addr) error {
	if !addr.IsValid() {
		return errDisallowedDestination
	}
	addr = addr.Unmap()
	if addr.Is6() {
		b := addr.As16()
		switch {
		case nat64Prefix.Contains(addr):
			return checkPublicAddr(netip.AddrFrom4([4]byte{b[12], b[13], b[14], b[15]}))
		case nat64LocalPrefix.Contains(addr):
			return errDisallowedDestination
		case sixToFourPrefix.Contains(addr):
			return checkPublicAddr(netip.AddrFrom4([4]byte{b[2], b[3], b[4], b[5]}))
		case !globalUnicastV6.Contains(addr):
			return errDisallowedDestination
		}
	}
	if addr.IsLoopback() || addr.IsPrivate() || addr.IsUnspecified() ||
		addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() ||
		addr.IsInterfaceLocalMulticast() || addr.IsMulticast() {
		return errDisallowedDestination
	}
	for _, p := range nonPublicPrefixes {
		if p.Contains(addr) {
			return errDisallowedDestination
		}
	}
	return nil
}

// checkURLHostLiteral refuses a URL whose host is a non-public IP literal.
// The dial-time check already covers direct connections; this pre-check also
// covers a download sent through an operator-configured proxy, where the
// agent dials the proxy and never sees the destination address.
func checkURLHostLiteral(u *url.URL, check func(netip.Addr) error) error {
	host := strings.TrimSuffix(u.Hostname(), ".")
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return nil // a DNS name: judged at dial time
	}
	if err := check(addr); err != nil {
		return fmt.Errorf("%w (%s)", err, host)
	}
	return nil
}

// downloadClientOptions configures newDownloadClient. The zero value is the
// production client; tests inject a policy, a simulated DNS mapping and a
// TLS config that trusts a test CA.
type downloadClientOptions struct {
	// checkAddr decides whether an IP may be connected to. nil means
	// checkPublicAddr.
	checkAddr func(netip.Addr) error
	// resolve, when set, rewrites a host:port dial address before the
	// guarded dial — a test stand-in for DNS. The policy still judges the
	// rewritten address.
	resolve func(addr string) string
	// proxy selects a proxy per request. nil means http.ProxyFromEnvironment.
	proxy func(*http.Request) (*url.URL, error)
	// tlsConfig overrides the transport's TLS config (tests only).
	tlsConfig *tls.Config
}

func newDownloadClient(opts downloadClientOptions) *http.Client {
	check := opts.checkAddr
	if check == nil {
		check = checkPublicAddr
	}
	proxy := opts.proxy
	if proxy == nil {
		proxy = http.ProxyFromEnvironment
	}

	guarded := &net.Dialer{
		Timeout:   downloadDialTimeout,
		KeepAlive: 30 * time.Second,
		// Control runs after DNS resolution with the concrete ip:port about
		// to be connected, once per connection attempt.
		Control: func(network, address string, _ syscall.RawConn) error {
			ap, err := netip.ParseAddrPort(address)
			if err != nil {
				return fmt.Errorf("%w (%s)", errDisallowedDestination, address)
			}
			if err := check(ap.Addr()); err != nil {
				return fmt.Errorf("%w (%s)", err, ap.Addr())
			}
			return nil
		},
	}
	plain := &net.Dialer{Timeout: downloadDialTimeout, KeepAlive: 30 * time.Second}

	newTransport := func() *http.Transport {
		return &http.Transport{
			TLSClientConfig:       opts.tlsConfig,
			ForceAttemptHTTP2:     true,
			TLSHandshakeTimeout:   downloadTLSHandshakeTimeout,
			ResponseHeaderTimeout: downloadResponseHeaderTimeout,
			IdleConnTimeout:       downloadIdleConnTimeout,
			MaxIdleConns:          4,
		}
	}

	// direct carries every request the proxy func routes to no proxy
	// (no proxy configured, or NO_PROXY): it never uses a proxy and every
	// connection it makes is judged by the guarded dialer.
	direct := newTransport()
	direct.Proxy = nil
	direct.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if opts.resolve != nil {
			addr = opts.resolve(addr)
		}
		return guarded.DialContext(ctx, network, addr)
	}

	// proxied carries only requests the proxy func routed to an operator
	// proxy, so every connection it dials is to that proxy. The proxy is
	// configured by the operator (HTTPS_PROXY and friends), is commonly on a
	// private address, and is the egress control point for proxied traffic,
	// so its dial is not judged; net/http resolves and canonicalizes the
	// proxy host itself. A request that reaches it without a proxy fails
	// rather than dialing directly.
	proxied := newTransport()
	proxied.Proxy = func(req *http.Request) (*url.URL, error) {
		u, err := proxy(req)
		if err == nil && u == nil {
			return nil, errors.New("internal error: direct request on the proxied download transport")
		}
		return u, err
	}
	proxied.DialContext = plain.DialContext

	return &http.Client{
		Transport: &downloadTransport{
			check:   check,
			proxy:   proxy,
			direct:  direct,
			proxied: proxied,
		},
		Timeout:       downloadOverallTimeout,
		CheckRedirect: checkDownloadRedirect,
	}
}

// downloadTransport is the download client's RoundTripper. For every
// request it sends — the first hop and each redirect hop — it applies
// checkURLHostLiteral before anything leaves the process (so before any
// proxy sees it), then routes the request by its own proxy decision: to the
// proxied transport when an operator proxy applies, otherwise to the
// guarded direct transport.
type downloadTransport struct {
	check   func(netip.Addr) error
	proxy   func(*http.Request) (*url.URL, error)
	direct  *http.Transport
	proxied *http.Transport
}

func (t *downloadTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	fail := func(err error) (*http.Response, error) {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, err
	}
	if err := checkURLHostLiteral(req.URL, t.check); err != nil {
		return fail(err)
	}
	u, err := t.proxy(req)
	if err != nil {
		return fail(err)
	}
	if u != nil {
		return t.proxied.RoundTrip(req)
	}
	return t.direct.RoundTrip(req)
}

func (t *downloadTransport) CloseIdleConnections() {
	t.direct.CloseIdleConnections()
	t.proxied.CloseIdleConnections()
}

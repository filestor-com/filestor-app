// Package agentapi provides the HTTP client for every request that carries
// an agent credential to the Filestor server: enrollment (the enrollment
// token in the body), the WebSocket ticket, the update manifest and the
// update ack (the X-Agent-Id / X-Agent-Secret headers).
//
// Go's default client follows redirects and copies custom headers such as
// X-Agent-Secret to the new target, even on another host or over plain
// HTTP; 307 and 308 also re-send the body. No supported deployment
// redirects these endpoints: the agent derives every URL from the configured
// --server, and a reverse proxy in front of the backend answers them
// directly. The client therefore refuses every redirect, so a credential is
// only ever sent to the URL the agent built.
package agentapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// ErrRedirectRefused is wrapped by the error a client from NewClient
// returns when the server answers with a redirect.
var ErrRedirectRefused = errors.New("refusing to follow a redirect on a credential-bearing request to the Filestor server; set --server to the backend's final URL")

// RequestTimeout bounds one control-plane request end to end: connecting,
// sending, the response headers and reading the whole body (FIX-79,
// docs/design/fix-79-agent-control-plane-bounds.md). Without it a server
// that stalls, or trickles its body, holds the enrollment, the WebSocket
// ticket or the update loop forever.
const RequestTimeout = 30 * time.Second

// MaxResponseBytes bounds a control-plane JSON response (enrollment, ticket,
// manifest). The largest, the update manifest, is a few KiB (release notes
// are at most 4096 bytes).
const MaxResponseBytes = 64 << 10

// MaxErrorBodyBytes bounds the part of a failure response quoted in an error.
const MaxErrorBodyBytes = 2 << 10

// ErrResponseTooLarge is returned by DecodeJSON for a body over its limit.
var ErrResponseTooLarge = fmt.Errorf("response from the Filestor server is larger than %d bytes", MaxResponseBytes)

// NewClient returns a client that differs from http.DefaultClient in its
// CheckRedirect and its RequestTimeout: a nil transport means
// http.DefaultTransport, and there is no cookie jar. Tests pass their own
// transport.
func NewClient(transport http.RoundTripper) *http.Client {
	return newClient(transport, RequestTimeout)
}

func newClient(transport http.RoundTripper, timeout time.Duration) *http.Client {
	return &http.Client{Transport: transport, CheckRedirect: refuseRedirect, Timeout: timeout}
}

// DecodeJSON decodes at most MaxResponseBytes of body into v; a longer body
// is ErrResponseTooLarge, never read to its end.
func DecodeJSON(body io.Reader, v any) error {
	data, err := io.ReadAll(io.LimitReader(body, MaxResponseBytes+1))
	if err != nil {
		return err
	}
	if len(data) > MaxResponseBytes {
		return ErrResponseTooLarge
	}
	return json.Unmarshal(data, v)
}

// ErrorBody is at most MaxErrorBodyBytes of a failure response, for an
// error message.
func ErrorBody(body io.Reader) string {
	data, _ := io.ReadAll(io.LimitReader(body, MaxErrorBodyBytes))
	return string(data)
}

// refuseRedirect never lets the client send the redirected request, so its
// headers and body never leave the process.
func refuseRedirect(req *http.Request, via []*http.Request) error {
	if req.Response != nil {
		return fmt.Errorf("%w (status %d)", ErrRedirectRefused, req.Response.StatusCode)
	}
	return ErrRedirectRefused
}

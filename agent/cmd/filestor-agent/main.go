package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/sungkim11/filestor-agent/internal/agentapi"
	"github.com/sungkim11/filestor-agent/internal/updater"
)

// serverClient sends the credential-bearing enrollment and WebSocket-ticket
// requests. It refuses every redirect, so neither the enrollment token nor
// X-Agent-Secret is sent anywhere but the configured server (see package
// agentapi).
var serverClient = agentapi.NewClient(nil)

// Version is overridden at build time with `-ldflags "-X main.Version=..."`.
// The default orders below every release (updater.DevelopmentVersion).
var Version = updater.DevelopmentVersion

const (
	defaultConfigDir = ".config/filestor-agent"
	configFileName   = "config.json"
	maxReadBytes     = 32 * 1024 * 1024
	// maxConcurrentReads bounds read bodies held in memory at once.
	maxConcurrentReads = 8
	// maxListEntries bounds one directory listing (FIX-78): the server asks
	// for the whole directory on every page and sorts it itself, so this cap
	// is what bounds each page's work and response. A larger directory is
	// refused with codeTooLarge; the backend holds responses to the same cap.
	maxListEntries = 10_000
	// listReadChunk is how many directory entries are read at a time, so a
	// huge directory is never read past the cap.
	listReadChunk = 1_000

	// defaultUpdateChannel is the channel releases are normally published
	// to; an operator opts an agent into another one explicitly.
	defaultUpdateChannel = "stable"
	// defaultAutoUpdate keeps security fixes flowing without operator
	// action. Every release is operator-signed for this agent's channel and
	// platform and strictly newer than the running version, so automatic
	// installation cannot downgrade or cross channels. Operators who need
	// change control turn it off and still receive mandatory releases.
	defaultAutoUpdate = true
)

// updatePolicy is the effective, validated update channel and auto-update
// setting from the agent's config.
func (c Config) updatePolicy() (channel string, autoUpdate bool, err error) {
	channel = updater.TrimLikeBackend(c.UpdateChannel)
	if channel == "" {
		channel = defaultUpdateChannel
	}
	if err := updater.ValidateChannel(channel); err != nil {
		return "", false, err
	}
	autoUpdate = defaultAutoUpdate
	if c.AutoUpdate != nil {
		autoUpdate = *c.AutoUpdate
	}
	return channel, autoUpdate, nil
}

type Config struct {
	AgentID      string   `json:"agentId"`
	AgentSecret  string   `json:"agentSecret"`
	Server       string   `json:"server"`
	AllowedRoots []string `json:"allowedRoots"`
	// Optional Cloudflare-Tunnel handoff for downloads (saves backend egress).
	// All four fields must be set for the HTTP server to start. Configured via
	// `filestor-agent configure-tunnel`.
	TunnelKey      string `json:"tunnelKey,omitempty"`
	TunnelHTTPBind string `json:"tunnelHttpBind,omitempty"`
	TunnelHTTPPort int    `json:"tunnelHttpPort,omitempty"`
	TunnelHostname string `json:"tunnelHostname,omitempty"`
	// Update policy, owned by the agent (SEC-18b). The server cannot change
	// either value: the agent requests manifests for UpdateChannel, refuses
	// releases signed for any other channel, and applies a non-mandatory
	// release only when AutoUpdate is true. Set at enrollment
	// (--update-channel, --auto-update) or by editing this file; empty means
	// the defaults (defaultUpdateChannel, defaultAutoUpdate).
	UpdateChannel string `json:"updateChannel,omitempty"`
	AutoUpdate    *bool  `json:"autoUpdate,omitempty"`
}

type Request struct {
	ID string `json:"id"`
	Op string `json:"op"`
	// Root is the backend root (absolute agent-host path) the request was
	// authorized against. Required: Path (and To) must lie inside it, and
	// the operation is confined to it (see fsroot.go).
	Root      string `json:"root"`
	Path      string `json:"path,omitempty"`
	To        string `json:"to,omitempty"`
	Offset    int64  `json:"offset,omitempty"`
	Length    int64  `json:"length,omitempty"`
	Exclusive bool   `json:"exclusive,omitempty"`
	// Truncate on a body-less write empties an existing file in place (or
	// creates it) instead of the default O_EXCL "New file" create.
	Truncate bool `json:"truncate,omitempty"`
	// TimeoutMs is how long the server waits for this request before giving
	// up on it. The agent handles the request under the same deadline, so
	// work the server has abandoned (and whose capacity it has reused) stops
	// instead of piling up behind slow reads.
	TimeoutMs int64 `json:"timeoutMs,omitempty"`
}

type EntryDTO struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Size     int64  `json:"size"`
	Mtime    int64  `json:"mtime"`
	MimeType string `json:"mimeType,omitempty"`
}

type Response struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
	// Code classifies a failure from a closed set (codeNotFound,
	// codeExists; empty for anything else). The server maps it to an HTTP
	// status and never shows Error to a client (MED-666).
	Code    string     `json:"code,omitempty"`
	Entries []EntryDTO `json:"entries,omitempty"`
	Entry   *EntryDTO  `json:"entry,omitempty"`
	Size    int64      `json:"size,omitempty"`
	Op      string     `json:"op,omitempty"`
}

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(2)
	}
	switch os.Args[1] {
	case "enroll":
		if err := runEnroll(os.Args[2:]); err != nil {
			log.Fatalf("enroll failed: %v", err)
		}
	case "run":
		if err := runAgent(os.Args[2:]); err != nil {
			log.Fatalf("agent stopped: %v", err)
		}
	case "configure-tunnel":
		if err := runConfigureTunnel(os.Args[2:]); err != nil {
			log.Fatalf("configure-tunnel failed: %v", err)
		}
	default:
		printUsage()
		os.Exit(2)
	}
}

func printUsage() {
	fmt.Fprintf(os.Stderr, `filestor-agent — bridge customer-local files into Filestor

USAGE
  filestor-agent enroll           --server wss://app.filestor.com/agent --token <token> --allowed-roots <paths>
  filestor-agent run              [--config <path>]
  filestor-agent configure-tunnel --hostname <h> --key <k> [--port 8443] [--bind 127.0.0.1]

The enrollment command does a one-time HTTP POST to <serverHttp>/api/agents/enroll
exchanging the one-time token for a long-lived agent secret, then writes
~/.config/filestor-agent/config.json. After that, "filestor-agent run" reconnects on boot.

configure-tunnel sets up the Cloudflare-Tunnel handoff for downloads, which
Filestor requires for every agent (the generated installer runs it): once
configured, the agent starts a local HTTP server alongside the WebSocket
connection. Pair it with cloudflared so the backend can issue 302s to the
tunnel instead of proxying file bytes — see /docs/agents/tunnel.
`)
}

func runEnroll(args []string) error {
	fs := flag.NewFlagSet("enroll", flag.ExitOnError)
	server := fs.String("server", "", "WebSocket URL of the backend, e.g. wss://app.filestor.com/agent")
	token := fs.String("token", "", "Enrollment token from the Filestor UI")
	rootsCSV := fs.String("allowed-roots", "", "comma-separated absolute paths the agent may serve")
	configPath := fs.String("config", "", "override config file location")
	updateChannel := fs.String("update-channel", defaultUpdateChannel, "release channel this agent follows (it refuses releases signed for any other)")
	autoUpdate := fs.Bool("auto-update", defaultAutoUpdate, "apply non-mandatory releases automatically (mandatory releases always apply)")
	_ = fs.Parse(args)

	if *server == "" || *token == "" || *rootsCSV == "" {
		return errors.New("--server, --token, and --allowed-roots are required")
	}
	policy := Config{UpdateChannel: *updateChannel, AutoUpdate: autoUpdate}
	pinnedChannel, _, err := policy.updatePolicy()
	if err != nil {
		return fmt.Errorf("--update-channel: %w", err)
	}

	// FIX-73: the enrollment token travels to a URL derived from --server.
	if _, err := agentapi.ParseServerURL(*server); err != nil {
		return fmt.Errorf("--server: %w", err)
	}
	httpURL, err := wsToHTTP(*server)
	if err != nil {
		return err
	}
	enrollURL := strings.TrimSuffix(strings.TrimSuffix(httpURL, "/agent"), "/") + "/api/agents/enroll"

	body, err := json.Marshal(map[string]string{"token": *token})
	if err != nil {
		return err
	}
	req, err := http.NewRequest("POST", enrollURL, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := serverClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server returned %d: %s", resp.StatusCode, agentapi.ErrorBody(resp.Body))
	}
	var parsed struct {
		AgentID     string `json:"agentId"`
		AgentSecret string `json:"agentSecret"`
	}
	if err := agentapi.DecodeJSON(resp.Body, &parsed); err != nil {
		return err
	}

	cfg := Config{
		AgentID:       parsed.AgentID,
		AgentSecret:   parsed.AgentSecret,
		Server:        *server,
		AllowedRoots:  splitAndNormalize(*rootsCSV),
		UpdateChannel: pinnedChannel,
		AutoUpdate:    autoUpdate,
	}
	if err := saveConfig(cfg, *configPath); err != nil {
		return err
	}
	fmt.Println("Enrollment complete. Run `filestor-agent run` to start.")
	return nil
}

func runAgent(args []string) error {
	fs := flag.NewFlagSet("run", flag.ExitOnError)
	configPath := fs.String("config", "", "override config file location")
	updateInterval := fs.Duration("update-interval", time.Hour, "how often to check for updates")
	_ = fs.Parse(args)

	cfg, err := loadConfig(*configPath)
	if err != nil {
		return err
	}
	if cfg.AgentID == "" || cfg.AgentSecret == "" {
		return errors.New("missing agent credentials — run `enroll` first")
	}
	// FIX-73: the secret, the update manifest and every file byte go to
	// URLs derived from this one, so a config from before the rule that
	// names a plaintext server stops here instead of connecting.
	if _, err := agentapi.ParseServerURL(cfg.Server); err != nil {
		return fmt.Errorf("config server: %w (re-enroll with a wss:// --server)", err)
	}
	updateChannel, autoUpdate, err := cfg.updatePolicy()
	if err != nil {
		return fmt.Errorf("config updateChannel: %w", err)
	}

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	// Background updater. On a successful update, it execs into the new binary
	// and never returns.
	go func() {
		err := updater.Run(ctx, updater.Options{
			ServerHTTP:     wsServerToHTTP(cfg.Server),
			AgentID:        cfg.AgentID,
			AgentSecret:    cfg.AgentSecret,
			CurrentVersion: Version,
			Channel:        updateChannel,
			AutoUpdate:     autoUpdate,
			Interval:       *updateInterval,
			Logger:         log.Printf,
		})
		if err != nil && !errors.Is(err, context.Canceled) {
			log.Printf("updater exited: %v", err)
		}
	}()

	// Optional download-handoff HTTP server. Listens only when configured
	// (configure-tunnel set all four tunnel fields). Default off — preserves
	// existing zero-port-binding behavior for agents that don't opt in.
	if cfg.TunnelKey != "" && cfg.TunnelHTTPPort > 0 {
		go func() {
			if err := serveTunnelHTTP(ctx, cfg); err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, context.Canceled) {
				log.Printf("tunnel HTTP server exited: %v", err)
			}
		}()
	}

	backoff := time.Second
	for ctx.Err() == nil {
		if err := connectAndServe(ctx, cfg); err != nil {
			log.Printf("connection error: %v (retry in %s)", err, backoff)
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(backoff):
			}
			if backoff < time.Minute {
				backoff *= 2
			}
			continue
		}
		backoff = time.Second
	}
	return nil
}

func wsServerToHTTP(ws string) string {
	u, err := url.Parse(ws)
	if err != nil {
		return ws
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	}
	// /agent → strip
	u.Path = strings.TrimSuffix(u.Path, "/agent")
	return strings.TrimRight(u.String(), "/")
}

func requestWSTicket(ctx context.Context, cfg Config) (string, error) {
	// FIX-73: X-Agent-Secret goes only to a wss:// (or loopback) server.
	if _, err := agentapi.ParseServerURL(cfg.Server); err != nil {
		return "", err
	}
	ticketURL := wsServerToHTTP(cfg.Server) + "/api/agents/ws-ticket"
	req, err := http.NewRequestWithContext(ctx, "POST", ticketURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("X-Agent-Id", cfg.AgentID)
	req.Header.Set("X-Agent-Secret", cfg.AgentSecret)
	resp, err := serverClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("ws ticket returned %d: %s", resp.StatusCode, agentapi.ErrorBody(resp.Body))
	}
	var parsed struct {
		Ticket string `json:"ticket"`
	}
	if err := agentapi.DecodeJSON(resp.Body, &parsed); err != nil {
		return "", err
	}
	if parsed.Ticket == "" {
		return "", errors.New("ws ticket response missing ticket")
	}
	return parsed.Ticket, nil
}

func connectAndServe(ctx context.Context, cfg Config) error {
	ticket, err := requestWSTicket(ctx, cfg)
	if err != nil {
		return err
	}
	u, err := agentapi.ParseServerURL(cfg.Server)
	if err != nil {
		return err
	}
	q := u.Query()
	q.Set("ticket", ticket)
	u.RawQuery = q.Encode()

	// serverClient bounds the handshake by agentapi.RequestTimeout (the
	// library applies a client timeout to the dial only, never to the open
	// connection) and refuses redirects, which would carry the ticket.
	conn, _, err := websocket.Dial(ctx, u.String(), &websocket.DialOptions{HTTPClient: serverClient})
	if err != nil {
		return err
	}
	defer conn.Close(websocket.StatusNormalClosure, "")

	// Request handlers run on goroutines that can outlive this connection
	// (e.g. while waiting for a read slot). Give them a context that ends
	// with the connection, not just the process, so their waits are
	// abandoned on disconnect instead of consuming slots for a dead socket.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	log.Printf("connected to %s", cfg.Server)

	// Hello: tell the server who we are so the dashboard can show our
	// version and our (locally owned, read-only to the server) update policy.
	updateChannel, autoUpdate, err := cfg.updatePolicy()
	if err != nil {
		return err
	}
	hello, _ := json.Marshal(map[string]any{
		"type":          "hello",
		"version":       Version,
		"os":            runtime.GOOS,
		"arch":          runtime.GOARCH,
		"updateChannel": updateChannel,
		"autoUpdate":    autoUpdate,
	})
	if err := conn.Write(ctx, websocket.MessageText, hello); err != nil {
		return fmt.Errorf("hello: %w", err)
	}

	rc := newRPCConn(conn)
	for {
		// Propagate connection-level errors (e.g. backend restart closing the
		// WS) up to the outer backoff loop. Discarding them caused a 99% CPU
		// hot-spin: Read on a closed conn returns immediately, and we'd loop
		// without ever reconnecting.
		if err := handleNext(ctx, conn, rc, cfg); err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
}

// handleNext reads one logical request from the connection. If the request
// is a `write` with a non-zero `length`, the next frame is expected to be
// the binary body and is consumed here, before the request is handed to a
// goroutine. The server writes a write's header and body back to back from
// its single-threaded event loop, so in this direction the body always
// directly follows its header. The reverse direction is different: replies
// come from concurrent goroutines, so read bodies are tagged with their
// request id (see rpcconn.go).
func handleNext(ctx context.Context, ws *websocket.Conn, conn *rpcConn, cfg Config) error {
	typ, data, err := ws.Read(ctx)
	if err != nil {
		return err
	}
	if typ != websocket.MessageText {
		// Stray binary frame with no preceding write — discard.
		return nil
	}
	var req Request
	if err := json.Unmarshal(data, &req); err != nil {
		return nil
	}
	if req.Op == "write" && req.Length > 0 {
		if req.Length > maxReadBytes {
			reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "write payload exceeds size cap"})
			return nil
		}
		// coder/websocket defaults to 32 KiB per message. Only this next
		// message is a raw write body. Do not raise the command limit.
		const commandLimit = 32 * 1024
		if req.Length > commandLimit {
			ws.SetReadLimit(req.Length)
			defer ws.SetReadLimit(commandLimit)
		}
		btyp, body, err := ws.Read(ctx)
		if err != nil {
			return err
		}
		if btyp != websocket.MessageBinary {
			reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "expected binary body after write header"})
			return nil
		}
		if int64(len(body)) != req.Length {
			reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "body length did not match announced length"})
			return nil
		}
		go func() {
			rctx, cancel := requestContext(ctx, req)
			defer cancel()
			handleWithBody(rctx, conn, cfg, req, body)
		}()
		return nil
	}
	go serveRequest(ctx, conn, cfg, req)
	return nil
}

// requestContext bounds a request's handling by the deadline the server
// gave it (Request.TimeoutMs), within the connection's lifetime.
func requestContext(ctx context.Context, req Request) (context.Context, context.CancelFunc) {
	if req.TimeoutMs > 0 {
		return context.WithTimeout(ctx, time.Duration(req.TimeoutMs)*time.Millisecond)
	}
	return context.WithCancel(ctx)
}

func serveRequest(ctx context.Context, conn *rpcConn, cfg Config, req Request) {
	rctx, cancel := requestContext(ctx, req)
	defer cancel()
	dispatchRequest(rctx, conn, cfg, req)
}

// dispatchRequest handles a body-less request. A variable only so tests can
// observe the context a request is handled with.
var dispatchRequest = handle

func handle(ctx context.Context, conn *rpcConn, cfg Config, req Request) {
	if req.Op == "read" {
		// Bound how many reads run at once (SEC-08). The slot is taken
		// BEFORE the root or the file is opened, so reads waiting behind
		// slow ones hold no descriptors, and they give up when their
		// request deadline or the connection ends. The server also caps
		// body calls per agent; this holds even if it didn't.
		select {
		case readSlots <- struct{}{}:
			defer func() { <-readSlots }()
		case <-ctx.Done():
			return
		}
	}
	s, err := openScope(cfg.AllowedRoots, req.Root, req.Path)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	defer s.Close()
	switch req.Op {
	case "list":
		handleList(ctx, conn, s, req)
	case "stat":
		handleStat(ctx, conn, s, req)
	case "read":
		handleRead(ctx, conn, s, req)
	case "write":
		// write with no body == "create empty file" (used by `New file`),
		// or — with `truncate` — "save this file as empty". Writes with a
		// body are dispatched through handleWithBody from the connection
		// loop, which read the binary frame inline.
		if req.Truncate {
			handleTruncate(ctx, conn, s, req)
			return
		}
		handleWriteEmpty(ctx, conn, s, req)
	case "mkdir":
		handleMkdir(ctx, conn, s, req)
	case "rename":
		// The target must be inside the SAME backend root.
		relTo, ok := relWithin(req.Root, req.To)
		if !ok {
			reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "target not in the request's root"})
			return
		}
		handleRename(ctx, conn, s, req, relTo)
	case "delete":
		handleDelete(ctx, conn, s, req)
	default:
		reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "unknown op: " + req.Op})
	}
}

func handleList(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	dir, err := openDirForList(s.root, s.rel)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	entries, err := readDirBounded(dir, maxListEntries)
	_ = dir.Close()
	if errors.Is(err, errDirectoryTooLarge) {
		reply(ctx, conn, Response{ID: req.ID, OK: false, Code: codeTooLarge, Error: err.Error()})
		return
	}
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	out := make([]EntryDTO, 0, len(entries))
	for _, e := range entries {
		if ctx.Err() != nil {
			return // the server gave up on this request
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, EntryDTO{
			Name:  e.Name(),
			Type:  fileType(info),
			Size:  info.Size(),
			Mtime: info.ModTime().UnixMilli(),
		})
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true, Entries: out})
}

var errDirectoryTooLarge = fmt.Errorf("directory has more than %d entries", maxListEntries)

// readDirBounded reads at most limit entries, listReadChunk at a time, and
// fails with errDirectoryTooLarge as soon as one more exists.
func readDirBounded(dir interface {
	ReadDir(n int) ([]os.DirEntry, error)
}, limit int) ([]os.DirEntry, error) {
	var out []os.DirEntry
	for {
		chunk, err := dir.ReadDir(listReadChunk)
		out = append(out, chunk...)
		if len(out) > limit {
			return nil, errDirectoryTooLarge
		}
		if errors.Is(err, io.EOF) || (err == nil && len(chunk) == 0) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
	}
}

func handleStat(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	info, err := s.root.Lstat(s.rel)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true, Entry: &EntryDTO{
		Name:  filepath.Base(req.Path),
		Type:  fileType(info),
		Size:  info.Size(),
		Mtime: info.ModTime().UnixMilli(),
	}})
}

// handleRead runs with a read slot already held (see handle).
func handleRead(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	// Regular files only, opened without blocking (FIX-80): a FIFO or device
	// would hold this read slot indefinitely.
	f, info, err := openForRead(s.root, s.rel)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	defer f.Close()
	// The byte range: from `offset` (clamped to the file) for `length` bytes
	// when given, else to the end. Bounded reads (the indexers' text
	// previews) then never load the whole file.
	start := req.Offset
	if start < 0 {
		start = 0
	}
	if start > info.Size() {
		start = info.Size()
	}
	n := info.Size() - start
	if req.Length > 0 && req.Length < n {
		n = req.Length
	}
	if n > maxReadBytes {
		reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "file too large for single read"})
		return
	}
	// Read exactly n bytes straight into the tagged frame, so a file growing
	// underneath us can't push the reply past the size cap.
	var frame []byte
	if n > 0 {
		var payload []byte
		if frame, payload, err = taggedBodyFrame(req.ID, int(n)); err != nil {
			reply(ctx, conn, errorResponse(req.ID, err))
			return
		}
		// ReadAt may report io.EOF alongside a complete read that ends at
		// EOF, so success is "got every byte", not "err == nil". A file
		// that shrank since the stat fails the read.
		if got, err := f.ReadAt(payload, start); got != len(payload) {
			if err == nil {
				err = io.ErrUnexpectedEOF
			}
			reply(ctx, conn, errorResponse(req.ID, err))
			return
		}
	}
	// Header announcing the size, then the tagged body (none when empty).
	if err := conn.sendWithBody(ctx, Response{ID: req.ID, OK: true, Op: "read", Size: n}, frame); err != nil {
		log.Printf("read reply failed: %v", err)
	}
}

// readSlots bounds concurrent read bodies held in memory. It matches the
// server's per-agent body-call cap (FILESTOR_AGENT_MAX_BODY_CALLS, default 8).
var readSlots = make(chan struct{}, maxConcurrentReads)

func handleWriteEmpty(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	// O_EXCL: fail if the file already exists. Local-fs behaviour matches —
	// `filesystem.service.ts createEntry` throws "Entry already exists" — so
	// agent-backed roots should behave consistently. Operators expect
	// "New file" to fail rather than silently truncate an existing one.
	f, err := s.root.OpenFile(s.rel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	_ = f.Close()
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

func handleTruncate(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	if err := truncateFile(s.root, s.rel); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

// truncateFile empties rel (within root) in place, creating it if missing.
// Truncating (rather than delete + recreate) keeps an existing file's mode
// and ownership, and opening a directory for writing fails instead of
// touching it.
func truncateFile(root *os.Root, rel string) error {
	f, err := root.OpenFile(rel, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	return f.Close()
}

func handleWriteBody(ctx context.Context, conn *rpcConn, s *rootScope, req Request, body []byte) {
	if req.Exclusive {
		// Attach-fallback exclusive create: fail if the path already exists
		// instead of silently overwriting a concurrent writer's file.
		f, err := s.root.OpenFile(s.rel, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err != nil {
			reply(ctx, conn, errorResponse(req.ID, err))
			return
		}
		_, werr := f.Write(body)
		cerr := f.Close()
		if werr != nil {
			_ = s.root.Remove(s.rel)
			reply(ctx, conn, errorResponse(req.ID, werr))
			return
		}
		if cerr != nil {
			reply(ctx, conn, errorResponse(req.ID, cerr))
			return
		}
		reply(ctx, conn, Response{ID: req.ID, OK: true})
		return
	}
	// Uploads OVERWRITE by design (matches saveUpload semantics on every
	// other backend). Only new-file creation is gated by O_EXCL above / exclusive.
	if err := s.root.WriteFile(s.rel, body, 0o644); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

// handleWithBody is the dispatch path for requests that carry an inline
// binary body (currently only `write`).
func handleWithBody(ctx context.Context, conn *rpcConn, cfg Config, req Request, body []byte) {
	s, err := openScope(cfg.AllowedRoots, req.Root, req.Path)
	if err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	defer s.Close()
	switch req.Op {
	case "write":
		handleWriteBody(ctx, conn, s, req, body)
	default:
		reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "op does not accept a body"})
	}
}

func handleMkdir(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	// Mkdir, not MkdirAll — fail if the directory already exists, matching
	// local-fs behaviour ("Entry already exists").
	if err := s.root.Mkdir(s.rel, 0o755); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

func handleRename(ctx context.Context, conn *rpcConn, s *rootScope, req Request, relTo string) {
	if s.rel == "." || relTo == "." {
		reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "cannot rename the root itself"})
		return
	}
	if err := s.root.Rename(s.rel, relTo); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

func handleDelete(ctx context.Context, conn *rpcConn, s *rootScope, req Request) {
	if s.rel == "." {
		reply(ctx, conn, Response{ID: req.ID, OK: false, Error: "cannot delete the root itself"})
		return
	}
	// RemoveAll succeeds on a missing path; deleting what isn't there is
	// not_found instead, as on object-storage roots (MED-666).
	if _, err := s.root.Lstat(s.rel); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	if err := s.root.RemoveAll(s.rel); err != nil {
		reply(ctx, conn, errorResponse(req.ID, err))
		return
	}
	reply(ctx, conn, Response{ID: req.ID, OK: true})
}

// Failure codes the server maps to HTTP statuses. A closed set: any other
// failure carries no code.
const (
	codeNotFound = "not_found"
	codeExists   = "exists"
	codeTooLarge = "too_large"
)

// errorCode classifies err for Response.Code.
func errorCode(err error) string {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return codeNotFound
	case errors.Is(err, fs.ErrExist):
		return codeExists
	}
	return ""
}

// errorResponse is the failure reply for err, classified by errorCode.
func errorResponse(id string, err error) Response {
	return Response{ID: id, OK: false, Error: err.Error(), Code: errorCode(err)}
}

func fileType(info os.FileInfo) string {
	if info.IsDir() {
		return "directory"
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return "symlink"
	}
	return "file"
}

func splitAndNormalize(csv string) []string {
	parts := strings.Split(csv, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if abs, err := filepath.Abs(p); err == nil {
			out = append(out, abs)
		} else {
			out = append(out, p)
		}
	}
	return out
}

func configFilePath(override string) (string, error) {
	if override != "" {
		return override, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, defaultConfigDir, configFileName), nil
}

func saveConfig(cfg Config, override string) error {
	path, err := configFilePath(override)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

func loadConfig(override string) (Config, error) {
	path, err := configFilePath(override)
	if err != nil {
		return Config{}, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func wsToHTTP(server string) (string, error) {
	u, err := url.Parse(server)
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	}
	return u.String(), nil
}

// --- Cloudflare-Tunnel handoff -------------------------------------------

func runConfigureTunnel(args []string) error {
	fs := flag.NewFlagSet("configure-tunnel", flag.ExitOnError)
	hostname := fs.String("hostname", "", "tunnel hostname (e.g. agent-1.example.com)")
	key := fs.String("key", "", "signing key from the Filestor admin UI")
	bind := fs.String("bind", "127.0.0.1", "address the local HTTP server binds to")
	port := fs.Int("port", 8443, "TCP port the local HTTP server listens on")
	configPath := fs.String("config", "", "override config file location")
	clear := fs.Bool("disable", false, "clear the tunnel config (overrides --hostname/--key)")
	_ = fs.Parse(args)

	cfg, err := loadConfig(*configPath)
	if err != nil {
		return fmt.Errorf("read config: %w (run `enroll` first?)", err)
	}

	if *clear {
		cfg.TunnelHostname = ""
		cfg.TunnelKey = ""
		cfg.TunnelHTTPBind = ""
		cfg.TunnelHTTPPort = 0
	} else {
		if *hostname == "" || *key == "" {
			return errors.New("--hostname and --key are required (or pass --disable)")
		}
		cfg.TunnelHostname = *hostname
		cfg.TunnelKey = *key
		cfg.TunnelHTTPBind = *bind
		cfg.TunnelHTTPPort = *port
	}

	if err := saveConfig(cfg, *configPath); err != nil {
		return fmt.Errorf("write config: %w", err)
	}
	if *clear {
		fmt.Println("Tunnel handoff disabled. Restart the agent for changes to take effect.")
	} else {
		fmt.Printf("Tunnel handoff configured. The agent will listen on %s:%d and accept HMAC-signed requests for %s after restart.\n", cfg.TunnelHTTPBind, cfg.TunnelHTTPPort, cfg.TunnelHostname)
	}
	return nil
}

type tunnelPayload struct {
	// Root is the backend root the download was authorized against; the
	// read is confined to it like any RPC (fsroot.go). Signed with Path.
	Root      string `json:"root"`
	Path      string `json:"path"`
	ExpiresAt int64  `json:"expiresAt"`
	AgentID   string `json:"agentId"`
}

// serveTunnelHTTP runs a tiny HTTP server that accepts HMAC-signed download
// requests and streams the file. The server is reachable from the browser only
// via cloudflared (or whatever HTTPS reverse proxy the admin configures); the
// agent itself binds to 127.0.0.1 by default.
func serveTunnelHTTP(ctx context.Context, cfg Config) error {
	mux := http.NewServeMux()
	mux.HandleFunc("/dl", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}

		token := r.URL.Query().Get("token")
		sig := r.URL.Query().Get("sig")
		if token == "" || sig == "" {
			http.Error(w, "missing token or sig", http.StatusUnauthorized)
			return
		}

		// HMAC verification: the backend signed `token` with `cfg.TunnelKey`.
		// We recompute the MAC and constant-time-compare. Reject before doing
		// anything filesystem-touching.
		expectedRaw := hmacSign(cfg.TunnelKey, token)
		gotRaw, err := base64.RawURLEncoding.DecodeString(sig)
		if err != nil || subtle.ConstantTimeCompare(expectedRaw, gotRaw) != 1 {
			http.Error(w, "bad signature", http.StatusUnauthorized)
			return
		}

		// Decode the payload. The path and expiry come from the token, NOT
		// from URL query params, so they're covered by the signature.
		tokenJSON, err := base64.RawURLEncoding.DecodeString(token)
		if err != nil {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		var p tunnelPayload
		if err := json.Unmarshal(tokenJSON, &p); err != nil {
			http.Error(w, "bad token payload", http.StatusUnauthorized)
			return
		}
		if p.ExpiresAt < time.Now().UnixMilli() {
			http.Error(w, "token expired", http.StatusUnauthorized)
			return
		}
		if p.AgentID != cfg.AgentID {
			http.Error(w, "wrong agent", http.StatusUnauthorized)
			return
		}
		// Every failure body below is a fixed string. OS error text
		// (syscall names, errno wording, the root-relative path) goes to
		// the agent's local log only, never to the requester (MED-672,
		// docs/design/agent-tunnel-download-errors.md).
		s, err := openScope(cfg.AllowedRoots, p.Root, p.Path)
		if err != nil {
			log.Printf("tunnel download: scope refused: %q", err.Error())
			http.Error(w, "path not allowed", http.StatusForbidden)
			return
		}
		defer s.Close()

		f, stat, err := openForRead(s.root, s.rel)
		if errors.Is(err, errIsDirectory) || errors.Is(err, errNotRegular) {
			http.Error(w, "not a regular file", http.StatusBadRequest)
			return
		}
		if err != nil {
			log.Printf("tunnel download: open failed: %q", err.Error())
			http.Error(w, "Not found", http.StatusNotFound)
			return
		}
		defer f.Close()

		// http.ServeContent handles Range requests, conditional GETs, and
		// the Content-Length/Content-Type response headers. We set the
		// Content-Disposition ourselves so the browser saves the file under
		// its original name. CR/LF/quote in the filename would break the
		// header format (or split it, in pathological cases), so scrub them
		// — files on the agent host can be created out-of-band (rsync, scp,
		// manual mkfile) with arbitrary bytes in their names.
		safeName := safeHeaderFilename(filepath.Base(p.Path))
		w.Header().Set("Content-Disposition", `attachment; filename="`+safeName+`"`)
		http.ServeContent(w, r, filepath.Base(p.Path), stat.ModTime(), f)
	})

	addr := net.JoinHostPort(cfg.TunnelHTTPBind, fmt.Sprintf("%d", cfg.TunnelHTTPPort))
	srv := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("tunnel HTTP server listening on %s (hostname=%s)", addr, cfg.TunnelHostname)

	// Graceful shutdown on ctx done.
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	return srv.ListenAndServe()
}

func hmacSign(key, message string) []byte {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(message))
	return mac.Sum(nil)
}

// safeHeaderFilename replaces characters that would break (or split) an HTTP
// header line. Linux filesystems permit CR/LF/quote/backslash in filenames,
// so this is defense-in-depth for files placed on the agent host out-of-band.
func safeHeaderFilename(name string) string {
	return strings.NewReplacer(
		"\r", "_",
		"\n", "_",
		`"`, "_",
		`\`, "_",
	).Replace(name)
}

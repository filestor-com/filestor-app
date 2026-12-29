package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"

	"github.com/coder/websocket"
)

// frameWriter is the write half of the agent's server connection.
// *websocket.Conn satisfies it (and serializes individual writes); tests
// substitute a recorder.
type frameWriter interface {
	Write(ctx context.Context, typ websocket.MessageType, p []byte) error
}

// rpcConn is how request handlers answer the server.
type rpcConn struct {
	w frameWriter
}

func newRPCConn(w frameWriter) *rpcConn { return &rpcConn{w: w} }

func (c *rpcConn) send(ctx context.Context, resp Response) error {
	data, err := json.Marshal(resp)
	if err != nil {
		return err
	}
	return c.w.Write(ctx, websocket.MessageText, data)
}

// maxTaggedIDLen bounds the request id carried in a tagged body frame. The
// server issues UUIDs (36 bytes).
const maxTaggedIDLen = 64

// taggedBodyFrame allocates a response body frame for request `id`:
//
//	[1 byte: len(id)] [id bytes] [size body bytes]
//
// and returns the frame plus the payload slice to fill. The body goes
// straight into the frame, so it is never copied.
//
// Requests run on their own goroutines, so one read's header and body frames
// can interleave with another's. The server therefore matches a body to its
// call by this request id, never by arrival order
// (backend/src/services/agent-registry.service.ts, decodeTaggedAgentBody).
func taggedBodyFrame(id string, size int) (frame []byte, payload []byte, err error) {
	if len(id) == 0 || len(id) > maxTaggedIDLen {
		return nil, nil, errors.New("request id length out of range for a tagged body frame")
	}
	frame = make([]byte, 1+len(id)+size)
	frame[0] = byte(len(id))
	copy(frame[1:], id)
	return frame, frame[1+len(id):], nil
}

// sendWithBody writes the JSON header and then the tagged body frame built
// by taggedBodyFrame. A nil frame (an empty body) sends no binary frame: the
// header's omitted size already tells the server the body is empty.
func (c *rpcConn) sendWithBody(ctx context.Context, resp Response, frame []byte) error {
	if err := c.send(ctx, resp); err != nil {
		return err
	}
	if frame == nil {
		return nil
	}
	return c.w.Write(ctx, websocket.MessageBinary, frame)
}

func reply(ctx context.Context, conn *rpcConn, resp Response) {
	if err := conn.send(ctx, resp); err != nil {
		log.Printf("reply failed: %v", err)
	}
}

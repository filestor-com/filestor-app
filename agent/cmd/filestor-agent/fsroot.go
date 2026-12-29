package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// Every file RPC names the backend root it was authorized against
// (Request.Root) alongside the absolute target path. The agent confines the
// operation to THAT root, not to the union of its allowed roots:
//
//  1. The root must lie lexically inside one of the configured allowed
//     roots, and the path inside the root.
//  2. The allowed root is opened with os.OpenRoot and the backend root
//     inside it with Root.OpenRoot. Every operation then goes through the
//     resulting *os.Root, which resolves paths descriptor-relatively and
//     refuses any symlink or ".." that would leave it.
//
// So a symlink in root A pointing into root B is refused for an RPC naming
// root A, even though B is also an allowed root, and swapping a path
// component for a symlink between check and use cannot escape: there is no
// separate check (SEC-14).
//
// Symlinks inside a root are followed only when RELATIVE and staying in the
// root. os.Root refuses every absolute symlink target, including one that
// happens to point back inside the root. That is deliberate (fail closed):
// honoring absolute targets would mean resolving host paths by hand next to
// os.Root, the separate-resolution step this design removes.

var errScopeDenied = errors.New("path not in allowed roots")

// rootScope is an operation's confinement: the opened backend root and the
// target path relative to it ("." is the root itself).
type rootScope struct {
	root *os.Root
	rel  string
}

func (s *rootScope) Close() { _ = s.root.Close() }

// relWithin returns p relative to base when p is base or lexically inside
// it, and false otherwise. Both must be absolute and free of ".." segments.
func relWithin(base, p string) (string, bool) {
	if !cleanAbsolute(base) || !cleanAbsolute(p) {
		return "", false
	}
	rel, err := filepath.Rel(filepath.Clean(base), filepath.Clean(p))
	if err != nil {
		return "", false
	}
	if rel == "." || filepath.IsLocal(rel) {
		return rel, true
	}
	return "", false
}

// cleanAbsolute reports whether p is a non-empty absolute path with no ".."
// segment. ".." is refused outright rather than cleaned away so a path that
// tries to climb is an error, not silently another path.
func cleanAbsolute(p string) bool {
	if p == "" || !filepath.IsAbs(p) {
		return false
	}
	for _, seg := range strings.FieldsFunc(filepath.ToSlash(p), func(r rune) bool { return r == '/' }) {
		if seg == ".." {
			return false
		}
	}
	return true
}

// openScope opens the backend root `rootPath` beneath the allowed root that
// contains it and returns `path` relative to it.
func openScope(allowedRoots []string, rootPath, path string) (*rootScope, error) {
	rel, ok := relWithin(rootPath, path)
	if !ok {
		return nil, errScopeDenied
	}
	// Try every allowed root that lexically contains rootPath. Overlapping
	// allowed roots (e.g. /srv/a and /srv) must not make the outcome depend
	// on their configured order: a root that can't be opened securely
	// beneath a narrow allowed root may still be opened beneath a broader
	// one that the operator also allowed.
	for _, allowed := range allowedRoots {
		allowedAbs, err := filepath.Abs(filepath.Clean(allowed))
		if err != nil {
			continue
		}
		rootRel, ok := relWithin(allowedAbs, rootPath)
		if !ok {
			continue
		}
		parent, err := os.OpenRoot(allowedAbs)
		if err != nil {
			// A configured root that doesn't exist is skipped (fail closed
			// for it), not trusted textually.
			continue
		}
		if rootRel == "." {
			return &rootScope{root: parent, rel: rel}, nil
		}
		// OpenRoot within the allowed root: a backend root that is (or
		// passes through) a symlink leading outside it is refused here.
		sub, err := parent.OpenRoot(rootRel)
		_ = parent.Close()
		if err != nil {
			continue
		}
		return &rootScope{root: sub, rel: rel}, nil
	}
	return nil, errScopeDenied
}

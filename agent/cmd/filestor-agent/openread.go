package main

import (
	"errors"
	"os"
)

// FIX-80 (docs/design/fix-80-agent-regular-file-reads.md): reads and
// listings open their target without blocking and accept only a regular
// file or a directory. open(2) on a FIFO waits for a writer, and reading a
// device can stream forever; a read holds one of the agent's
// maxConcurrentReads slots for as long as it runs, so a handful of FIFOs
// used to take every slot for good.

// errNotRegular refuses anything a read can't be bounded on.
var errNotRegular = errors.New("not a regular file")

// errNotDirectory refuses listing anything but a directory.
var errNotDirectory = errors.New("not a directory")

// openForRead opens rel in root without blocking (readOpenFlag) and returns
// it only when it is a regular file; otherwise it is closed and the error is
// errNotRegular, or "is a directory" for a directory, as before.
func openForRead(root *os.Root, rel string) (*os.File, os.FileInfo, error) {
	f, err := root.OpenFile(rel, readOpenFlag, 0)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, nil, err
	}
	if info.IsDir() {
		_ = f.Close()
		return nil, nil, errIsDirectory
	}
	if !info.Mode().IsRegular() {
		_ = f.Close()
		return nil, nil, errNotRegular
	}
	return f, info, nil
}

// errIsDirectory keeps the message a read of a directory always had.
var errIsDirectory = errors.New("is a directory")

// openDirForList opens rel without blocking and returns it only when it is a
// directory.
func openDirForList(root *os.Root, rel string) (*os.File, error) {
	f, err := root.OpenFile(rel, readOpenFlag, 0)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	if !info.IsDir() {
		_ = f.Close()
		return nil, errNotDirectory
	}
	return f, nil
}

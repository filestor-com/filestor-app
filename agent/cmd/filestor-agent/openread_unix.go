//go:build !windows

package main

import (
	"os"
	"syscall"
)

// readOpenFlag opens without waiting: O_NONBLOCK makes open(2) of a FIFO
// with no writer return at once instead of blocking, and has no effect on
// regular files or directories, which are the only kinds then accepted.
const readOpenFlag = os.O_RDONLY | syscall.O_NONBLOCK

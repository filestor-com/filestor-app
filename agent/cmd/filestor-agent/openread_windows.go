//go:build windows

package main

import "os"

// readOpenFlag: Windows has no FIFO special files on disk to block on, and
// the regular-file check in openForRead still refuses anything else.
const readOpenFlag = os.O_RDONLY

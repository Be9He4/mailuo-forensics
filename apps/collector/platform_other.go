//go:build !windows

package main

import (
	"errors"
	"os"
	"strings"
)

func localVolume(path string) error {
	if strings.HasPrefix(path, "//") {
		return errors.New("network paths are not allowed")
	}
	return nil
}
func reparse(info os.FileInfo) bool            { return info.Mode()&os.ModeSymlink != 0 }
func openWorker(path string) (*os.File, error) { return os.Open(path) }

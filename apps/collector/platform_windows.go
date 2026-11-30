package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var getDriveType = syscall.NewLazyDLL("kernel32.dll").NewProc("GetDriveTypeW")

func localVolume(path string) error {
	volume := filepath.VolumeName(path)
	if volume == "" && !filepath.IsAbs(path) && !strings.HasPrefix(path, "\\") && !strings.HasPrefix(path, "/") {
		return nil
	}
	if len(volume) != 2 || volume[1] != ':' || !filepath.IsAbs(path) {
		return errors.New("only ordinary local drive paths are allowed")
	}
	root, err := syscall.UTF16PtrFromString(volume + "\\")
	if err != nil {
		return err
	}
	kind, _, _ := getDriveType.Call(uintptr(unsafe.Pointer(root)))
	if kind != 2 && kind != 3 && kind != 6 {
		return errors.New("drive is not a local fixed, removable or RAM disk")
	}
	return nil
}

func reparse(info os.FileInfo) bool {
	attr, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return !ok || attr.FileAttributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0
}

func openWorker(path string) (*os.File, error) {
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_READ,
		nil, syscall.OPEN_EXISTING, syscall.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(handle), path), nil
}

package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

var reservedPath = regexp.MustCompile(`(?i)^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])($| *\.)`)
var invalidPath = regexp.MustCompile(`[\x00-\x1f<>:"|?*\\]`)

func relativeName(name string) bool {
	if !utf8.ValidString(name) || len(name) == 0 || len(name) > 1024 {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || invalidPath.MatchString(part) || strings.HasSuffix(part, ".") ||
			strings.HasSuffix(part, " ") || reservedPath.MatchString(part) {
			return false
		}
	}
	return true
}

func absoluteLocal(path string) (string, error) {
	// Do not clean away traversal or malformed Windows names.
	raw := filepath.ToSlash(path)
	tail := strings.TrimPrefix(raw, filepath.ToSlash(filepath.VolumeName(path)))
	if value := strings.Trim(tail, "/"); value != "" && !relativeName(value) {
		return "", errors.New("invalid local path components")
	}
	if err := localVolume(path); err != nil {
		return "", err
	}
	full, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	if err = localVolume(full); err != nil {
		return "", err
	}
	return full, nil
}

// Inspect each component before traversing it; on Windows reparse includes junctions,
// mount points and non-symlink tags.
func ordinary(path string, directory bool) (os.FileInfo, error) {
	if !filepath.IsAbs(path) {
		return nil, errors.New("absolute path required")
	}
	if err := localVolume(path); err != nil {
		return nil, err
	}
	parent := filepath.Dir(path)
	if parent != path {
		if _, err := ordinary(parent, true); err != nil {
			// An absent ancestor is not an absent leaf.
			return nil, fmt.Errorf("unsafe or unavailable parent %s: %v", parent, err)
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if reparse(info) || (directory && !info.IsDir()) || (!directory && !info.Mode().IsRegular()) {
		return nil, fmt.Errorf("not an ordinary %s: %s", map[bool]string{true: "directory", false: "file"}[directory], path)
	}
	return info, nil
}

func checkDestination(program, dest string) error {
	programInfo, err := ordinary(program, true)
	if err != nil {
		return err
	}
	// Compare both file IDs and named paths: NTFS short names and local
	// drive aliases can point to the same installation directory.
	canonicalProgram, err := filepath.EvalSymlinks(program)
	if err != nil {
		return err
	}
	if _, err = ordinary(filepath.Dir(dest), true); err != nil {
		return err
	}
	canonicalParent, err := filepath.EvalSymlinks(filepath.Dir(dest))
	if err != nil {
		return err
	}
	actual := filepath.Join(canonicalParent, filepath.Base(dest))
	ancestor := filepath.Dir(dest)
	_, err = ordinary(dest, true)
	if err == nil {
		ancestor = dest
		actual, err = filepath.EvalSymlinks(dest)
		if err != nil {
			return err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	for {
		info, err := ordinary(ancestor, true)
		if err != nil {
			return err
		}
		if os.SameFile(programInfo, info) {
			return errors.New("output cannot be in the collector installation directory")
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			break
		}
		ancestor = parent
	}
	rel, err := filepath.Rel(canonicalProgram, actual)
	if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return errors.New("output cannot be in the collector installation directory")
	}
	if err = requireEmpty(dest); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func requireEmpty(dir string) error {
	if _, err := ordinary(dir, true); err != nil {
		return err
	}
	f, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Readdirnames(1)
	if err == nil {
		return errors.New("output directory is not empty")
	}
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}

type artifact struct {
	RelativePath string `json:"relativePath"`
	SizeBytes    string `json:"sizeBytes"`
	SHA256       string `json:"sha256"`
}

func validArtifact(a artifact) bool {
	n, err := strconv.ParseUint(a.SizeBytes, 10, 64)
	return relativeName(a.RelativePath) && shaPattern.MatchString(a.SHA256) &&
		err == nil && a.SizeBytes == strconv.FormatUint(n, 10)
}

func checkedOpen(path string) (*os.File, os.FileInfo, error) {
	before, err := ordinary(path, false)
	if err != nil {
		return nil, nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, err
	}
	if err = unchanged(f, path, before); err != nil {
		f.Close()
		return nil, nil, err
	}
	return f, before, nil
}

func unchanged(f *os.File, path string, before os.FileInfo) error {
	open, err := f.Stat()
	if err != nil {
		return err
	}
	named, err := ordinary(path, false)
	if err != nil {
		return err
	}
	if !os.SameFile(before, open) || !os.SameFile(open, named) ||
		before.Size() != open.Size() || before.Size() != named.Size() ||
		!before.ModTime().Equal(open.ModTime()) || !before.ModTime().Equal(named.ModTime()) {
		return fmt.Errorf("file changed while reading: %s", path)
	}
	return nil
}

func digestOpen(f *os.File, path string, before os.FileInfo) (artifact, error) {
	h := sha256.New()
	count, err := io.Copy(h, f)
	if err != nil {
		return artifact{}, err
	}
	if count != before.Size() {
		return artifact{}, errors.New("short or changing artifact")
	}
	if err = unchanged(f, path, before); err != nil {
		return artifact{}, err
	}
	return artifact{SizeBytes: strconv.FormatInt(count, 10), SHA256: hex.EncodeToString(h.Sum(nil))}, nil
}

func digest(root, name string) (artifact, error) {
	if !relativeName(name) {
		return artifact{}, fmt.Errorf("invalid artifact path %q", name)
	}
	path := filepath.Join(root, filepath.FromSlash(name))
	f, info, err := checkedOpen(path)
	if err != nil {
		return artifact{}, err
	}
	defer f.Close()
	a, err := digestOpen(f, path, info)
	a.RelativePath = name
	return a, err
}

func readControl(path string, limit int) ([]byte, error) {
	f, info, err := checkedOpen(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if info.Size() > int64(limit) {
		return nil, fmt.Errorf("control file exceeds size limit: %s", path)
	}
	data, err := io.ReadAll(io.LimitReader(f, int64(limit)+1))
	if err != nil {
		return nil, err
	}
	if len(data) > limit || int64(len(data)) != info.Size() {
		return nil, errors.New("short or oversized control file")
	}
	if err = unchanged(f, path, info); err != nil {
		return nil, err
	}
	return data, nil
}

func decode(data []byte, value any, strict bool) error {
	if !utf8.Valid(data) {
		return errors.New("invalid UTF-8")
	}
	p := json.NewDecoder(bytes.NewReader(data))
	if strict {
		p.DisallowUnknownFields()
	}
	if err := p.Decode(value); err != nil {
		return err
	}
	if err := p.Decode(new(any)); err != io.EOF {
		return errors.New("trailing JSON content")
	}
	return nil
}

func writeNew(path string, data []byte) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}

// Copy and verify in one pass; no file from the Worker is moved into the output unverified.
func makePlainDirectories(path string) error {
	if _, err := ordinary(path, true); err == nil {
		return nil
	}
	parent := filepath.Dir(path)
	if parent == path {
		return errors.New("unsafe destination root")
	}
	if err := makePlainDirectories(parent); err != nil {
		return err
	}
	if err := os.Mkdir(path, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	_, err := ordinary(path, true)
	return err
}

func copyArtifact(src, dest string, expected artifact) error {
	from, before, err := checkedOpen(src)
	if err != nil {
		return err
	}
	defer from.Close()
	if err = makePlainDirectories(filepath.Dir(dest)); err != nil {
		return err
	}
	to, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	h := sha256.New()
	count, err := io.Copy(io.MultiWriter(to, h), from)
	if err == nil {
		err = to.Sync()
	}
	if err = errors.Join(err, to.Close()); err != nil {
		return err
	}
	if err = unchanged(from, src, before); err != nil {
		return err
	}
	if expected.SizeBytes != strconv.FormatInt(count, 10) || expected.SHA256 != hex.EncodeToString(h.Sum(nil)) {
		return fmt.Errorf("artifact digest/size mismatch: %s", expected.RelativePath)
	}
	return nil
}

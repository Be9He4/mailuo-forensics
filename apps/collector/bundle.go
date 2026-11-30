package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"
)

const workerManifestName = "worker-manifest_sha256.txt"
const warningsName = "export_warnings.json"
const reportName = "report.json"
const diagnosticsName = "diagnostics.json"

type hostIdentity struct {
	Hostname string `json:"hostname"`
}
type receipt struct {
	Version          string `json:"version"`
	CollectorVersion string `json:"collectorVersion"`
	Worker           struct {
		workerIdentity
		SHA256 string `json:"sha256"`
	} `json:"worker"`
	RunID         string       `json:"runId"`
	Options       options      `json:"options"`
	Host          hostIdentity `json:"host"`
	StartedAt     string       `json:"startedAt"`
	FinishedAt    string       `json:"finishedAt"`
	ExitCode      *int         `json:"exitCode"`
	Outcome       string       `json:"outcome"`
	WorkerOutcome *string      `json:"workerOutcome"`
	Issues        []string     `json:"issues"`
	Artifacts     []artifact   `json:"artifacts"`
}

func artifactMap(values []artifact) (map[string]artifact, error) {
	if len(values) == 0 || len(values) > 4096 {
		return nil, errors.New("invalid artifact count")
	}
	result := make(map[string]artifact, len(values))
	for _, a := range values {
		key := strings.ToLower(a.RelativePath)
		if !validArtifact(a) || result[key].RelativePath != "" || key == receiptName {
			return nil, fmt.Errorf("unsafe or duplicate artifact: %s", a.RelativePath)
		}
		result[key] = a
	}
	return result, nil
}

func manifestBytes(files []artifact) []byte {
	var b strings.Builder
	b.WriteString("\xef\xbb\xbf" + manifestTitle + "\n\n文件\t大小\tSHA256\n")
	for _, a := range files {
		fmt.Fprintf(&b, "%s\t%s\t%s\n", a.RelativePath, a.SizeBytes, a.SHA256)
	}
	return []byte(b.String())
}

func parseManifest(raw []byte, own bool) (map[string]artifact, error) {
	if !utf8.Valid(raw) {
		return nil, errors.New("manifest is not UTF-8")
	}
	lines := strings.Split(strings.ReplaceAll(string(bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})), "\r\n", "\n"), "\n")
	if own && lines[0] != manifestTitle {
		return nil, errors.New("not a standalone collector manifest")
	}
	header := -1
	for i, line := range lines {
		if line == "文件\t大小\tSHA256" {
			header = i
			break
		}
	}
	if header < 0 {
		return nil, errors.New("missing manifest header")
	}
	var entries []artifact
	for _, line := range lines[header+1:] {
		if line == "" {
			continue
		}
		p := strings.Split(line, "\t")
		if len(p) != 3 || strings.EqualFold(p[0], manifestName) {
			return nil, errors.New("invalid manifest row")
		}
		entries = append(entries, artifact{p[0], p[1], p[2]})
	}
	return artifactMap(entries)
}

func walkFiles(root string, visit func(string) error) error {
	if _, err := ordinary(root, true); err != nil {
		return err
	}
	count := 0
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == root {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		count++
		if count > 8192 || !relativeName(rel) {
			return fmt.Errorf("invalid or excessive package entries: %s", rel)
		}
		if _, err = ordinary(path, d.IsDir()); err != nil {
			return err
		}
		if !d.IsDir() {
			return visit(rel)
		}
		return nil
	})
}

func readWarnings(dir string) ([]string, error) {
	b, err := readControl(filepath.Join(dir, warningsName), controlLimit)
	if err != nil {
		return nil, err
	}
	var value struct {
		Warnings []string `json:"warnings"`
	}
	if err = decode(b, &value, true); err != nil {
		return nil, err
	}
	if value.Warnings == nil {
		return nil, errors.New("invalid export warnings")
	}
	return value.Warnings, nil
}

func verifyBundle(dir string) (receipt, error) {
	var r receipt
	raw, err := readControl(filepath.Join(dir, receiptName), 2<<20)
	if err != nil {
		return r, err
	}
	if err = decode(raw, &r, true); err != nil {
		return r, err
	}
	if r.Version != wireVersion || !versionPattern.MatchString(r.CollectorVersion) ||
		r.Worker.Name != "LovelyWinInspect" || !versionPattern.MatchString(r.Worker.Version) ||
		r.Worker.Subsystem != "console" || !commitPattern.MatchString(r.Worker.UpstreamCommit) ||
		!shaPattern.MatchString(r.Worker.SHA256) || !uuidPattern.MatchString(r.RunID) ||
		!short(r.Host.Hostname) || !stamp(r.StartedAt) || !stamp(r.FinishedAt) ||
		r.Options.Days == 0 || (r.Options.EVTX && !r.Options.Attachments) || r.Issues == nil {
		return r, errors.New("invalid collector receipt")
	}
	expected, err := artifactMap(r.Artifacts)
	if err != nil {
		return r, err
	}
	raw, err = readControl(filepath.Join(dir, manifestName), controlLimit)
	if err != nil {
		return r, err
	}
	manifest, err := parseManifest(raw, true)
	if err != nil {
		return r, err
	}
	if len(manifest)+1 != len(expected) {
		return r, errors.New("manifest/receipt count mismatch")
	}
	for key, a := range manifest {
		if expected[key] != a {
			return r, fmt.Errorf("receipt/manifest mismatch: %s", a.RelativePath)
		}
	}
	seen := make(map[string]bool)
	err = walkFiles(dir, func(rel string) error {
		if rel == receiptName {
			return nil
		}
		want, ok := expected[strings.ToLower(rel)]
		if !ok || want.RelativePath != rel {
			return fmt.Errorf("unlisted package file: %s", rel)
		}
		a, err := digest(dir, rel)
		if err != nil {
			return err
		}
		if a != want {
			return fmt.Errorf("SHA-256/size mismatch: %s", rel)
		}
		seen[rel] = true
		return nil
	})
	if err != nil {
		return r, err
	}
	for _, a := range expected {
		if !seen[a.RelativePath] {
			return r, fmt.Errorf("missing package file: %s", a.RelativePath)
		}
	}
	for _, required := range []string{"stdout.log", "stderr.log", manifestName} {
		if !seen[required] {
			return r, fmt.Errorf("missing mandatory artifact: %s", required)
		}
	}
	switch r.Outcome {
	case "failed", "cancelled":
		if len(expected) != 3 {
			return r, errors.New("failed or cancelled receipt cannot authorize report artifacts")
		}
		return r, nil
	case "succeeded", "partial":
	default:
		return r, errors.New("unknown collector outcome")
	}
	if r.ExitCode == nil || r.WorkerOutcome == nil || (*r.WorkerOutcome != "complete" && *r.WorkerOutcome != "partial") {
		return r, errors.New("successful import requires Worker terminal and exit code")
	}
	if r.Outcome == "succeeded" && (*r.ExitCode != 0 || *r.WorkerOutcome != "complete" || len(r.Issues) > 0) {
		return r, errors.New("inconsistent successful collector outcome")
	}
	t, err := fileWire(dir, r.RunID, r.Options)
	if err != nil {
		return r, err
	}
	if t.Outcome != *r.WorkerOutcome || t.Report == nil || t.Diagnostics == nil ||
		t.Report.RelativePath == t.Diagnostics.RelativePath ||
		!strings.HasPrefix(t.Report.RelativePath, "worker-output/") || !strings.HasPrefix(t.Diagnostics.RelativePath, "worker-output/") ||
		!matchesDigest(expected[reportName], t.Report) || !matchesDigest(expected[diagnosticsName], t.Diagnostics) {
		return r, errors.New("Worker terminal does not match authoritative report/diagnostics")
	}
	raw, err = readControl(filepath.Join(dir, reportName), controlLimit)
	if err != nil {
		return r, err
	}
	report, err := checkReport(raw, r.Options)
	if err != nil {
		return r, err
	}
	if report.Host != r.Host || report.Started != r.StartedAt || report.Finished != r.FinishedAt {
		return r, errors.New("report does not match receipt provenance")
	}
	raw, err = readControl(filepath.Join(dir, diagnosticsName), controlLimit)
	if err != nil {
		return r, err
	}
	limited, err := checkDiagnostics(raw, r.RunID)
	if err != nil {
		return r, err
	}
	warnings, err := readWarnings(dir)
	if err != nil {
		return r, err
	}
	if (limited || t.ErrorCode != "" || t.ErrorMessage != "" || len(warnings) > 0 || len(report.Errors) > 0 || len(report.Gaps) > 0 || (r.Options.Attachments && t.Bundle == nil)) && r.Outcome != "partial" {
		return r, errors.New("restricted collection was reported as succeeded")
	}
	if t.Bundle != nil {
		if t.Bundle.RelativePath != "worker-output/bundle" {
			return r, errors.New("invalid native bundle location")
		}
		raw, err := readControl(filepath.Join(dir, workerManifestName), controlLimit)
		if err != nil {
			return r, err
		}
		native, err := parseManifest(raw, false)
		if err != nil {
			return r, err
		}
		if native[reportName] != expected[reportName] || native[warningsName] != expected[warningsName] ||
			len(expected) != len(native)+5 {
			return r, errors.New("native attachment manifest does not bind to the authoritative report/package")
		}
		for key, entry := range native {
			if expected[key] != entry {
				return r, fmt.Errorf("native attachment manifest mismatch: %s", key)
			}
		}
	} else if len(expected) != 6 {
		return r, errors.New("unexpected attachment artifacts without native bundle")
	}
	return r, nil
}

func matchesDigest(exported artifact, reference *artifact) bool {
	return reference != nil && exported.RelativePath != "" && exported.SizeBytes == reference.SizeBytes && exported.SHA256 == reference.SHA256
}

func sortArtifacts(values []artifact) {
	sort.Slice(values, func(i, j int) bool { return values[i].RelativePath < values[j].RelativePath })
}

const reservationName = ".mailuo-collector.lock"

type reservation struct {
	directory     string
	directoryInfo os.FileInfo
	lockInfo      os.FileInfo
}

func reserve(dir, id string) (reservation, error) {
	var r reservation
	if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return r, err
	}
	if err := requireEmpty(dir); err != nil {
		return r, err
	}
	before, err := ordinary(dir, true)
	if err != nil {
		return r, err
	}
	path := filepath.Join(dir, reservationName)
	if err = writeNew(path, []byte(id+"\n")); err != nil {
		return r, err
	}
	info, err := ordinary(path, false)
	if err != nil {
		return r, err
	}
	return reservation{dir, before, info}, nil
}

func (r reservation) check(exclusive bool) error {
	dir, err := ordinary(r.directory, true)
	if err != nil {
		return err
	}
	lock, err := ordinary(filepath.Join(r.directory, reservationName), false)
	if err != nil {
		return err
	}
	if !os.SameFile(r.directoryInfo, dir) || !os.SameFile(r.lockInfo, lock) {
		return errors.New("output reservation changed")
	}
	if exclusive {
		f, err := os.Open(r.directory)
		if err != nil {
			return err
		}
		defer f.Close()
		names, err := f.Readdirnames(2)
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		if len(names) != 1 || names[0] != reservationName {
			return errors.New("output directory changed during collection")
		}
	}
	return nil
}

func (r reservation) release() error {
	if err := r.check(false); err != nil {
		return err
	}
	return os.Remove(filepath.Join(r.directory, reservationName))
}

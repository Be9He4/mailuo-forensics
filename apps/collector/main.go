// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	wireVersion   = "1.0.0"
	workerName    = "LovelyWinInspectWorker.exe"
	manifestName  = "manifest_sha256.txt"
	receiptName   = "collector-receipt.json"
	manifestTitle = "Mailuo Standalone Collector evidence manifest v1"
	controlLimit  = 32 << 20
)

var shaPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
var commitPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)
var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
var versionPattern = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$`)

type options struct {
	Days        uint32 `json:"days"`
	Attachments bool   `json:"attachments"`
	EVTX        bool   `json:"evtx"`
}

type arguments struct {
	mode, path string
	options    options
}

func parse(args []string) (arguments, error) {
	if len(args) == 1 && args[0] == "--describe" {
		return arguments{mode: "describe"}, nil
	}
	if len(args) == 1 && args[0] == "--help" {
		return arguments{mode: "help"}, nil
	}
	if len(args) == 2 && args[0] == "--verify-bundle" && !strings.HasPrefix(args[1], "--") && args[1] != "" {
		return arguments{mode: "verify", path: args[1]}, nil
	}
	if len(args) > 0 && args[0] == "collect" {
		args = args[1:]
	}
	a := arguments{mode: "collect", options: options{Days: 1}}
	seen := map[string]bool{}
	for i := 0; i < len(args); i++ {
		flag := args[i]
		if seen[flag] {
			return arguments{}, fmt.Errorf("duplicate option: %s", flag)
		}
		seen[flag] = true
		switch flag {
		case "--attachments":
			a.options.Attachments = true
		case "--evtx":
			a.options.EVTX = true
		case "--out-dir", "--days":
			i++
			if i == len(args) || strings.HasPrefix(args[i], "--") || args[i] == "" {
				return arguments{}, fmt.Errorf("missing value for %s", flag)
			}
			if flag == "--out-dir" {
				a.path = args[i]
				continue
			}
			number, err := strconv.ParseUint(args[i], 10, 32)
			if err != nil || number == 0 {
				return arguments{}, errors.New("--days must be a positive u32")
			}
			a.options.Days = uint32(number)
		default:
			return arguments{}, fmt.Errorf("unknown argument: %s", flag)
		}
	}
	if a.path == "" {
		return arguments{}, errors.New("collect requires --out-dir")
	}
	if a.options.EVTX && !a.options.Attachments {
		return arguments{}, errors.New("--evtx requires --attachments")
	}
	return a, nil
}

type installManifest struct {
	Version          string `json:"version"`
	CollectorVersion string `json:"collectorVersion"`
	Worker           struct {
		File           string `json:"file"`
		SHA256         string `json:"sha256"`
		UpstreamCommit string `json:"upstreamCommit"`
	} `json:"worker"`
}

type workerIdentity struct {
	Name           string `json:"name"`
	Version        string `json:"version"`
	UpstreamCommit string `json:"upstreamCommit"`
	Subsystem      string `json:"subsystem"`
}

type descriptor struct {
	Protocol        string         `json:"protocol"`
	ProtocolVersion string         `json:"protocolVersion"`
	Worker          workerIdentity `json:"worker"`
	Platform        string         `json:"platform"`
	Capabilities    struct {
		Collect            bool  `json:"collect"`
		Attachments        bool  `json:"attachments"`
		EVTX               bool  `json:"evtx"`
		StructuredProgress bool  `json:"structuredProgress"`
		DiagnosticsSidecar bool  `json:"diagnosticsSidecar"`
		ResponseActions    *bool `json:"responseActions"`
	} `json:"capabilities"`
	Stages []struct {
		Key   string `json:"key"`
		Label string `json:"label"`
	} `json:"stages"`
}

type boundedWriter struct {
	data []byte
	max  int
}

func (b *boundedWriter) Write(p []byte) (int, error) {
	if len(p) > b.max-len(b.data) {
		return 0, errors.New("worker output too large")
	}
	b.data = append(b.data, p...)
	return len(p), nil
}

type installation struct {
	manifest installManifest
	worker   string
	locked   *os.File
}

func checkInstallation(dir string) (installation, error) {
	var in installation
	if _, err := ordinary(dir, true); err != nil {
		return in, err
	}
	raw, err := readControl(filepath.Join(dir, "collector-manifest.json"), 65536)
	if err != nil {
		return in, err
	}
	if err = decode(raw, &in.manifest, true); err != nil {
		return in, err
	}
	m := in.manifest
	if m.Version != wireVersion || !versionPattern.MatchString(m.CollectorVersion) || m.Worker.File != workerName ||
		!shaPattern.MatchString(m.Worker.SHA256) || !commitPattern.MatchString(m.Worker.UpstreamCommit) {
		return in, errors.New("invalid collector-manifest.json")
	}
	in.worker = filepath.Join(dir, workerName)
	before, err := ordinary(in.worker, false)
	if err != nil {
		return in, err
	}
	f, err := openWorker(in.worker)
	if err != nil {
		return in, err
	}
	artifact, err := digestOpen(f, in.worker, before)
	if err != nil || artifact.SHA256 != m.Worker.SHA256 {
		f.Close()
		if err != nil {
			return in, err
		}
		return in, errors.New("Worker SHA-256 mismatch; execution refused")
	}
	in.locked = f
	return in, nil
}

func (in installation) describe(ctx context.Context, dir string) (descriptor, []byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var d descriptor
	stdout, stderr := &boundedWriter{max: 65536}, &boundedWriter{max: 65536}
	cmd := exec.CommandContext(ctx, in.worker, "--describe")
	cmd.Dir, cmd.Stdout, cmd.Stderr = dir, stdout, stderr
	if err := cmd.Run(); err != nil {
		return d, nil, fmt.Errorf("worker describe: %w: %s", err, stderr.data)
	}
	line := strings.TrimSuffix(strings.TrimSuffix(string(stdout.data), "\n"), "\r")
	if strings.ContainsAny(line, "\r\n") {
		return d, nil, errors.New("worker descriptor must be one line")
	}
	if err := decode([]byte(line), &d, false); err != nil {
		return d, nil, err
	}
	c := d.Capabilities
	if d.Protocol != "wininspect-worker-jsonl" || d.ProtocolVersion != wireVersion || d.Platform != "win32" ||
		d.Worker.Name != "LovelyWinInspect" || !versionPattern.MatchString(d.Worker.Version) ||
		d.Worker.UpstreamCommit != in.manifest.Worker.UpstreamCommit || d.Worker.Subsystem != "console" ||
		!c.Collect || !c.StructuredProgress || !c.DiagnosticsSidecar ||
		c.ResponseActions == nil || *c.ResponseActions || (c.EVTX && !c.Attachments) || len(d.Stages) == 0 || len(d.Stages) > 10 {
		return d, nil, errors.New("unsupported or unsafe worker descriptor")
	}
	seen := map[string]bool{}
	for _, s := range d.Stages {
		if !stageKeys[s.Key] || seen[s.Key] || s.Label == "" {
			return d, nil, errors.New("invalid Worker stages")
		}
		seen[s.Key] = true
	}
	return d, []byte(line), nil
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	if err := run(ctx, os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		var result exitError
		if errors.As(err, &result) {
			os.Exit(result.code)
		}
		os.Exit(1)
	}
}

type exitError struct {
	code    int
	message string
}

func (e exitError) Error() string { return e.message }

func run(ctx context.Context, args []string, out io.Writer) error {
	a, err := parse(args)
	if err != nil {
		return exitError{2, err.Error()}
	}
	if a.mode == "help" {
		fmt.Fprintln(out, "MailuoCollector collect --out-dir <dir> [--days <u32>] [--attachments] [--evtx]\nMailuoCollector --describe\nMailuoCollector --verify-bundle <dir>")
		return nil
	}
	if a.mode == "verify" {
		dir, err := absoluteLocal(a.path)
		if err != nil {
			return err
		}
		r, err := verifyBundle(dir)
		if err != nil {
			return err
		}
		return json.NewEncoder(out).Encode(r)
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dir := filepath.Dir(exe)
	if a.mode == "collect" {
		a.path, err = absoluteLocal(a.path)
		if err != nil {
			return err
		}
		if err = checkDestination(dir, a.path); err != nil {
			return err
		}
	}
	in, err := checkInstallation(dir)
	if err != nil {
		return err
	}
	defer in.locked.Close()
	d, raw, err := in.describe(ctx, dir)
	if err != nil {
		return err
	}
	if a.mode == "describe" {
		return json.NewEncoder(out).Encode(struct {
			CollectorVersion string          `json:"collectorVersion"`
			WorkerSHA256     string          `json:"workerSha256"`
			Descriptor       json.RawMessage `json:"descriptor"`
		}{in.manifest.CollectorVersion, in.manifest.Worker.SHA256, raw})
	}
	if (a.options.Attachments && !d.Capabilities.Attachments) || (a.options.EVTX && !d.Capabilities.EVTX) {
		return exitError{2, "locked Worker does not support the selected options"}
	}
	r, err := collect(ctx, in, d, dir, a)
	if err != nil {
		return err
	}
	if err = json.NewEncoder(out).Encode(r); err != nil {
		return err
	}
	switch r.Outcome {
	case "succeeded":
		return nil
	case "partial":
		return exitError{3, "partial collection; see collector-receipt.json"}
	case "cancelled":
		return exitError{130, "collection cancelled; see collector-receipt.json"}
	default:
		return exitError{1, "collection failed; see collector-receipt.json"}
	}
}

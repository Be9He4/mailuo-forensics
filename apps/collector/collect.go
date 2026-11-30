package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func runID() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	raw[6], raw[8] = (raw[6]&0x0f)|0x40, (raw[8]&0x3f)|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", raw[:4], raw[4:6], raw[6:8], raw[8:10], raw[10:]), nil
}

func collect(ctx context.Context, in installation, d descriptor, program string, a arguments) (receipt, error) {
	r := receipt{Version: wireVersion, CollectorVersion: in.manifest.CollectorVersion, Options: a.options,
		StartedAt: time.Now().Format(time.RFC3339Nano), Outcome: "failed", Issues: []string{}}
	r.Worker.workerIdentity, r.Worker.SHA256 = d.Worker, in.manifest.Worker.SHA256
	var err error
	r.RunID, err = runID()
	if err != nil {
		return r, err
	}
	hostname, err := os.Hostname()
	if err != nil || !short(hostname) {
		return r, errors.New("cannot read local host identity")
	}
	r.Host.Hostname = hostname
	if err = checkDestination(program, a.path); err != nil {
		return r, err
	}
	reservation, err := reserve(a.path, r.RunID)
	if err != nil {
		return r, err
	}
	reserved := true
	defer func() {
		if reserved {
			_ = reservation.release()
		}
	}()
	stage, err := os.MkdirTemp(filepath.Dir(a.path), ".mailuo-collector-")
	if err != nil {
		return r, err
	}
	cleanup := true
	defer func() {
		if cleanup {
			if err := os.RemoveAll(stage); err != nil {
				fmt.Fprintln(os.Stderr, "could not remove private workspace:", err)
			}
		}
	}()
	runDir, pkg := filepath.Join(stage, "run"), filepath.Join(stage, "package")
	for _, dir := range []string{runDir, pkg} {
		if err = os.Mkdir(dir, 0700); err != nil {
			return r, err
		}
	}
	args := []string{"collect", "--run-id", r.RunID, "--run-dir", runDir, "--days", strconv.FormatUint(uint64(a.options.Days), 10)}
	if a.options.Attachments {
		args = append(args, "--attachments")
	}
	if a.options.EVTX {
		args = append(args, "--evtx")
	}
	stdout, err := os.OpenFile(filepath.Join(pkg, "stdout.log"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return r, err
	}
	stderr, err := os.OpenFile(filepath.Join(pkg, "stderr.log"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		stdout.Close()
		return r, err
	}
	cmd := exec.CommandContext(ctx, in.worker, args...)
	cmd.Dir, cmd.Stdout, cmd.Stderr = program, stdout, stderr
	exit := cmd.Run()
	if logErr := errors.Join(stdout.Sync(), stderr.Sync(), stdout.Close(), stderr.Close()); logErr != nil {
		return r, logErr
	}
	r.FinishedAt = time.Now().Format(time.RFC3339Nano)
	if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() >= 0 {
		c := cmd.ProcessState.ExitCode()
		r.ExitCode = &c
	}
	frame, protocolErr := fileWire(pkg, r.RunID, r.Options)
	if protocolErr == nil {
		r.WorkerOutcome = &frame.Outcome
	}

	switch {
	case ctx.Err() != nil:
		r.Outcome = "cancelled"
		r.Issues = append(r.Issues, "collection interrupted; unpublished Worker output was not used")
		// A killed Worker cannot attest to child shutdown. Do not touch its private run directory.
		cleanup = cmd.ProcessState == nil || (protocolErr == nil && frame.Outcome == "cancelled")
		if !cleanup {
			fmt.Fprintln(os.Stderr, "interrupted Worker workspace preserved for review:", stage)
		}
	case protocolErr != nil:
		r.Issues = append(r.Issues, protocolErr.Error())
		if exit != nil {
			r.Issues = append(r.Issues, exit.Error())
		}
	case frame.Outcome == "cancelled":
		r.Outcome = "cancelled"
	case frame.Outcome == "failed":
		r.Issues = append(r.Issues, "Worker reported failure")
	case r.ExitCode == nil:
		r.Issues = append(r.Issues, "Worker exited without a numeric exit code")
	default:
		if err = assemble(runDir, pkg, frame, &r); err != nil {
			// Retain the verbatim logs only; never package unauthenticated report/attachment bytes.
			if cleanErr := cleanAssembly(pkg); cleanErr != nil {
				return r, errors.Join(err, cleanErr)
			}
			r.Issues = append(r.Issues, err.Error())
		}
	}
	if frame.Summary != "" && r.Outcome != "succeeded" {
		r.Issues = append(r.Issues, frame.Summary)
	}
	if frame.ErrorMessage != "" {
		r.Issues = append(r.Issues, strings.TrimSpace(frame.ErrorCode+" "+frame.ErrorMessage))
	}

	var list []artifact
	if err = walkFiles(pkg, func(rel string) error {
		d, err := digest(pkg, rel)
		if err == nil {
			list = append(list, d)
		}
		return err
	}); err != nil {
		return r, err
	}
	sortArtifacts(list)
	if err = writeNew(filepath.Join(pkg, manifestName), manifestBytes(list)); err != nil {
		return r, err
	}
	m, err := digest(pkg, manifestName)
	if err != nil {
		return r, err
	}
	r.Artifacts = append(list, m)
	if _, err = artifactMap(r.Artifacts); err != nil {
		return r, err
	}
	raw, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return r, err
	}
	if len(raw) > 2<<20 {
		return r, errors.New("receipt exceeds limit")
	}
	if err = reservation.check(true); err != nil {
		return r, err
	}
	for _, f := range r.Artifacts {
		name := filepath.FromSlash(f.RelativePath)
		if err = copyArtifact(filepath.Join(pkg, name), filepath.Join(a.path, name), f); err != nil {
			return r, err
		}
	}
	if err = writeNew(filepath.Join(a.path, receiptName), append(raw, '\n')); err != nil {
		return r, err
	}
	if err = reservation.release(); err != nil {
		return r, err
	}
	reserved = false
	return r, nil
}

func fileWire(dir, id string, opts options) (frame, error) {
	file, info, err := checkedOpen(filepath.Join(dir, "stdout.log"))
	if err != nil {
		return frame{}, err
	}
	defer file.Close()
	if info.Size() > controlLimit {
		return frame{}, errors.New("Worker transcript exceeds limit")
	}
	f, err := readWire(file, id, opts)
	if err == nil {
		err = unchanged(file, filepath.Join(dir, "stdout.log"), info)
	}
	return f, err
}

func cleanAssembly(pkg string) error {
	entries, err := os.ReadDir(pkg)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.Name() != "stdout.log" && entry.Name() != "stderr.log" {
			if err = os.RemoveAll(filepath.Join(pkg, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

func assemble(run, pkg string, t frame, r *receipt) error {
	if t.Report == nil || t.Diagnostics == nil || t.Report.RelativePath == t.Diagnostics.RelativePath {
		return errors.New("Worker did not publish authoritative report and diagnostics")
	}
	for _, ref := range []*artifact{t.Report, t.Diagnostics} {
		first := strings.Split(ref.RelativePath, "/")[0]
		if !strings.EqualFold(first, "worker-output") {
			return errors.New("artifact is outside trusted Worker output directory")
		}
	}
	for _, pair := range []struct {
		ref  artifact
		name string
	}{{*t.Report, reportName}, {*t.Diagnostics, diagnosticsName}} {
		if err := copyArtifact(filepath.Join(run, filepath.FromSlash(pair.ref.RelativePath)), filepath.Join(pkg, pair.name), pair.ref); err != nil {
			return err
		}
	}
	raw, err := readControl(filepath.Join(pkg, reportName), controlLimit)
	if err != nil {
		return err
	}
	report, err := checkReport(raw, r.Options)
	if err != nil {
		return err
	}
	raw, err = readControl(filepath.Join(pkg, diagnosticsName), controlLimit)
	if err != nil {
		return err
	}
	restricted, err := checkDiagnostics(raw, r.RunID)
	if err != nil {
		return err
	}
	var issues []string
	if r.Options.Attachments && t.Bundle == nil {
		issues = append(issues, "Worker did not publish requested attachments")
	}
	if t.Bundle != nil {
		if t.Bundle.RelativePath != "worker-output/bundle" {
			return errors.New("unsupported Worker attachment directory")
		}
		if err = emitNativeBundle(filepath.Join(run, filepath.FromSlash(t.Bundle.RelativePath)), pkg, *t.Report); err != nil {
			return err
		}
	} else {
		data, err := json.Marshal(struct {
			Warnings []string `json:"warnings"`
		}{append([]string{}, issues...)})
		if err != nil {
			return err
		}
		if err = writeNew(filepath.Join(pkg, warningsName), data); err != nil {
			return err
		}
	}
	warnings, err := readWarnings(pkg)
	if err != nil {
		return err
	}
	if t.Outcome == "partial" {
		issues = append(issues, "Worker reported partial collection")
	}
	if *r.ExitCode != 0 {
		issues = append(issues, fmt.Sprintf("Worker exit code %d", *r.ExitCode))
	}
	if restricted {
		issues = append(issues, "Worker diagnostics report restricted sources")
	}
	if len(report.Errors) > 0 || len(report.Gaps) > 0 {
		issues = append(issues, "ScanReport contains errors or log gaps")
	}
	if len(warnings) > 0 {
		issues = append(issues, "attachment export has warnings")
	}
	if t.ErrorCode != "" || t.ErrorMessage != "" {
		issues = append(issues, "Worker terminal contains a warning")
	}
	r.Host, r.StartedAt, r.FinishedAt = report.Host, report.Started, report.Finished
	r.Issues = append(r.Issues, issues...)
	r.Outcome = "succeeded"
	if len(issues) > 0 {
		r.Outcome = "partial"
	}
	return nil
}

func emitNativeBundle(src, dest string, authority artifact) error {
	raw, err := readControl(filepath.Join(src, manifestName), controlLimit)
	if err != nil {
		return err
	}
	expected, err := parseManifest(raw, false)
	if err != nil {
		return err
	}
	if !matchesDigest(expected[reportName], &authority) || expected[reportName].RelativePath != reportName || expected[warningsName].RelativePath != warningsName {
		return errors.New("native bundle does not bind to the authoritative report")
	}
	seen := make(map[string]bool)
	err = walkFiles(src, func(name string) error {
		if name == manifestName {
			return nil
		}
		key := strings.ToLower(name)
		artifact, ok := expected[key]
		if !ok || artifact.RelativePath != name {
			return fmt.Errorf("unlisted native attachment: %s", name)
		}
		switch key {
		case receiptName, workerManifestName, diagnosticsName, "stdout.log", "stderr.log":
			return fmt.Errorf("reserved native attachment name: %s", name)
		case reportName:
			actual, err := digest(src, name)
			if err != nil {
				return err
			}
			if actual != artifact {
				return errors.New("native report digest does not match authority")
			}
		default:
			if err := copyArtifact(filepath.Join(src, filepath.FromSlash(name)), filepath.Join(dest, filepath.FromSlash(name)), artifact); err != nil {
				return err
			}
		}
		seen[key] = true
		return nil
	})
	if err != nil {
		return err
	}
	if len(seen) != len(expected) {
		return errors.New("listed native attachment missing")
	}
	return writeNew(filepath.Join(dest, workerManifestName), raw)
}

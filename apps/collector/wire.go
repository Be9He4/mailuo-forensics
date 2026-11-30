package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"time"
	"unicode/utf16"
)

var stageKeys = map[string]bool{"host": true, "registry": true, "process": true, "network": true, "persistence": true,
	"account": true, "event_log": true, "file": true, "baseline": true, "analysis": true}
var stageStates = map[string]bool{"running": true, "done": true, "partial": true, "failed": true, "skipped": true}
var sourceStates = map[string]bool{"ok": true, "empty": true, "access-denied": true, "channel-missing": true,
	"truncated": true, "parse-failed": true, "unsupported": true, "error": true}
var decimal = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)

func stamp(s string) bool { _, err := time.Parse(time.RFC3339Nano, s); return err == nil }
func short(s string) bool { return s != "" && len(utf16.Encode([]rune(s))) <= 1024 }
func unsigned(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var value string
	if raw[0] == '"' {
		if json.Unmarshal(raw, &value) != nil {
			return false
		}
	} else {
		value = string(raw)
	}
	_, err := strconv.ParseUint(value, 10, 64)
	return err == nil && decimal.MatchString(value)
}

type frame struct {
	Protocol     string                     `json:"protocolVersion"`
	RunID        string                     `json:"runId"`
	Seq          uint64                     `json:"seq"`
	Timestamp    string                     `json:"timestamp"`
	Elapsed      json.RawMessage            `json:"elapsedMs"`
	Kind         string                     `json:"kind"`
	Days         uint32                     `json:"days"`
	Attachments  *bool                      `json:"attachments"`
	EVTX         *bool                      `json:"evtx"`
	Elevated     *bool                      `json:"elevated"`
	Stage        string                     `json:"stage"`
	Status       string                     `json:"status"`
	Counts       map[string]json.RawMessage `json:"counts"`
	SourceIssues json.RawMessage            `json:"sourceIssues"`
	Outcome      string                     `json:"outcome"`
	Report       *artifact                  `json:"report"`
	Diagnostics  *artifact                  `json:"diagnostics"`
	Bundle       *struct {
		RelativePath string `json:"relativePath"`
	} `json:"bundle"`
	Summary      string `json:"summary"`
	ErrorCode    string `json:"errorCode"`
	ErrorMessage string `json:"errorMessage"`
}

func frameFields(fields map[string]json.RawMessage, kind string) bool {
	base := []string{"protocolVersion", "runId", "seq", "timestamp", "elapsedMs", "kind"}
	switch kind {
	case "started":
		base = append(base, "days", "attachments", "evtx", "elevated")
	case "stage":
		base = append(base, "stage", "status", "counts", "sourceIssues", "summary")
	case "terminal":
		base = append(base, "outcome", "report", "diagnostics", "bundle", "summary", "errorCode", "errorMessage")
	default:
		return false
	}
	for _, key := range base {
		delete(fields, key)
	}
	return len(fields) == 0
}

func readWire(r io.Reader, id string, opts options) (frame, error) {
	var terminal frame
	r = io.LimitReader(r, controlLimit+1)
	lines := bufio.NewReaderSize(r, (1<<20)+2)
	var seq uint64
	for {
		line, err := lines.ReadSlice('\n')
		if err == io.EOF && len(line) == 0 {
			break
		}
		if err != nil {
			return terminal, errors.New("oversized or unterminated Worker frame")
		}
		if terminal.Kind != "" {
			return terminal, errors.New("Worker output after terminal")
		}
		seq++
		line = bytes.TrimSuffix(bytes.TrimSuffix(line, []byte("\n")), []byte("\r"))
		if len(line) > 1<<20 || bytes.ContainsAny(line, "\r\n") {
			return terminal, errors.New("invalid Worker frame")
		}
		var f frame
		var fields map[string]json.RawMessage
		if decode(line, &f, true) != nil || json.Unmarshal(line, &fields) != nil || !frameFields(fields, f.Kind) ||
			f.RunID != id || f.Protocol != wireVersion || f.Seq != seq || !stamp(f.Timestamp) || !unsigned(f.Elapsed) {
			return terminal, fmt.Errorf("invalid Worker protocol frame %d", seq)
		}
		if seq == 1 && f.Kind != "started" {
			return terminal, errors.New("first Worker frame is not started")
		}
		switch f.Kind {
		case "started":
			if seq != 1 || f.Days != opts.Days || f.Attachments == nil || *f.Attachments != opts.Attachments ||
				f.EVTX == nil || *f.EVTX != opts.EVTX {
				return terminal, errors.New("Worker options mismatch")
			}
		case "stage":
			if !stageKeys[f.Stage] || !stageStates[f.Status] || !short(f.Summary) ||
				(f.SourceIssues != nil && !unsigned(f.SourceIssues)) {
				return terminal, errors.New("invalid Worker stage")
			}
			for _, count := range f.Counts {
				if !unsigned(count) {
					return terminal, errors.New("invalid Worker stage count")
				}
			}
		case "terminal":
			if f.Outcome != "complete" && f.Outcome != "partial" && f.Outcome != "failed" && f.Outcome != "cancelled" {
				return terminal, errors.New("invalid Worker terminal outcome")
			}
			if (f.Outcome == "complete" || f.Outcome == "partial") && f.Report == nil {
				return terminal, errors.New("missing Worker authority")
			}
			if (f.Report != nil && !validArtifact(*f.Report)) || (f.Diagnostics != nil && !validArtifact(*f.Diagnostics)) ||
				(f.Bundle != nil && (!opts.Attachments || !relativeName(f.Bundle.RelativePath))) {
				return terminal, errors.New("invalid Worker artifact reference")
			}
			terminal = f
		}
	}
	if terminal.Kind == "" {
		return terminal, errors.New("missing Worker terminal frame")
	}
	return terminal, nil
}

type scanReport struct {
	Tool     string       `json:"tool"`
	Started  string       `json:"started"`
	Finished string       `json:"finished"`
	Days     uint32       `json:"lookback_days"`
	Host     hostIdentity `json:"host"`
	Errors   []string     `json:"errors"`
	Gaps     []string     `json:"log_gaps"`
}

func checkReport(raw []byte, opts options) (scanReport, error) {
	var r scanReport
	raw = bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})
	if err := decode(raw, &r, false); err != nil {
		return r, err
	}
	if !short(r.Tool) || !short(r.Host.Hostname) || !stamp(r.Started) || !stamp(r.Finished) || r.Days != opts.Days {
		return r, errors.New("invalid ScanReport provenance")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return r, err
	}
	for _, key := range []string{"processes", "connections", "persistence", "accounts", "group_members",
		"sessions", "events", "files", "baseline", "findings", "timeline", "stages"} {
		var values []map[string]json.RawMessage
		if json.Unmarshal(fields[key], &values) != nil || values == nil {
			return r, fmt.Errorf("invalid ScanReport field %s", key)
		}
		for _, value := range values {
			if value == nil {
				return r, fmt.Errorf("invalid ScanReport row in %s", key)
			}
		}
	}
	if r.Errors == nil || r.Gaps == nil {
		return r, errors.New("invalid ScanReport errors or log_gaps")
	}
	return r, nil
}

func checkDiagnostics(raw []byte, runID string) (bool, error) {
	var d struct {
		Protocol    string `json:"protocolVersion"`
		RunID       string `json:"runId"`
		GeneratedAt string `json:"generatedAt"`
		Sources     []struct {
			Stage     string          `json:"stage"`
			ID        string          `json:"sourceId"`
			Label     string          `json:"label"`
			Status    string          `json:"status"`
			Count     json.RawMessage `json:"recordCount"`
			Truncated bool            `json:"truncated"`
			Code      *string         `json:"code"`
			Detail    string          `json:"detail"`
		} `json:"sources"`
	}
	if err := decode(raw, &d, true); err != nil {
		return false, err
	}
	if d.Protocol != wireVersion || d.RunID != runID || !stamp(d.GeneratedAt) || d.Sources == nil {
		return false, errors.New("invalid Worker diagnostics identity")
	}
	partial := false
	for _, s := range d.Sources {
		if !stageKeys[s.Stage] || !sourceStates[s.Status] || !short(s.ID) || !short(s.Label) ||
			(s.Count != nil && !unsigned(s.Count)) || (s.Code != nil && !short(*s.Code)) {
			return false, errors.New("invalid Worker diagnostic source")
		}
		partial = partial || s.Truncated || (s.Status != "ok" && s.Status != "empty")
	}
	return partial, nil
}

// Synthetic protocol peer for tests only. Performs no host collection.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const stamp = "2026-11-30T09:00:00.123456789+08:00"
const end = "2026-11-30T09:00:01.123456789+08:00"

type row = map[string]any

func write(path string, b []byte) {
	must(os.MkdirAll(filepath.Dir(path), 0700))
	must(os.WriteFile(path, b, 0600))
}
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func bytes(v any) []byte { b, e := json.Marshal(v); must(e); return b }
func reference(name string, b []byte) row {
	return row{"relativePath": name, "sizeBytes": strconv.Itoa(len(b)), "sha256": fmt.Sprintf("%x", sha256.Sum256(b))}
}

func main() {
	describe := row{"protocol": "wininspect-worker-jsonl", "protocolVersion": "1.0.0", "platform": "win32",
		"worker":       row{"name": "LovelyWinInspect", "version": "0.1.1", "upstreamCommit": "525087c48a96967705936ed2de3c736385e69931", "subsystem": "console"},
		"capabilities": row{"collect": true, "attachments": true, "evtx": true, "structuredProgress": true, "diagnosticsSidecar": true, "responseActions": false},
		"stages":       []row{{"key": "event_log", "label": "系统日志"}}}
	if os.Args[1] == "--describe" {
		fmt.Println(string(bytes(describe)))
		return
	}
	if os.Args[1] != "collect" {
		os.Exit(2)
	}
	args := map[string]string{}
	for i := 2; i < len(os.Args); i++ {
		key := os.Args[i]
		if key == "--attachments" || key == "--evtx" {
			args[key] = "1"
			continue
		}
		i++
		args[key] = os.Args[i]
	}
	mode := os.Getenv("MAILUO_SYNTHETIC_COLLECTOR")
	run := args["--run-id"]
	root := filepath.Join(args["--run-dir"], "worker-output")
	days, e := strconv.Atoi(args["--days"])
	must(e)
	attachments, evtx := args["--attachments"] == "1", args["--evtx"] == "1"
	seq := 0
	frame := func(v row) {
		seq++
		v["protocolVersion"], v["runId"], v["seq"], v["timestamp"], v["elapsedMs"] = "1.0.0", run, seq, stamp, "0"
		fmt.Println(string(bytes(v)))
	}
	frame(row{"kind": "started", "days": days, "attachments": attachments, "evtx": evtx})
	fmt.Fprint(os.Stderr, "synthetic stderr\r\n")
	outcome := "complete"
	code := 0
	if mode == "partial" {
		outcome, code = "partial", 7
	}
	if mode == "failed" {
		outcome, code = "failed", 1
	}
	if mode == "cancelled" {
		outcome, code = "cancelled", 1
	}
	report := row{"tool": "LovelyWinInspect 0.1.1", "started": stamp, "finished": end, "lookback_days": days,
		"host": row{"hostname": "SYNTHETIC-STANDALONE"}, "log_gaps": []string{}, "errors": []string{}}
	for _, key := range []string{"processes", "connections", "persistence", "accounts", "group_members", "sessions", "events", "files", "baseline", "findings", "timeline", "stages"} {
		report[key] = []row{}
	}
	report["processes"] = []row{{"pid": 42, "name": "synthetic", "memory_kb": json.RawMessage("18446744073709551615")}}
	raw := bytes(report)
	write(filepath.Join(root, "collection.json"), raw)
	status := "ok"
	if mode == "partial" {
		status = "access-denied"
	}
	diagnostic := bytes(row{"protocolVersion": "1.0.0", "runId": run, "generatedAt": end,
		"sources": []row{{"stage": "event_log", "sourceId": "synthetic", "label": "合成安全通道", "status": status, "recordCount": json.RawMessage("18446744073709551615")}}})
	write(filepath.Join(root, "diagnostics.json"), diagnostic)
	t := row{"kind": "terminal", "outcome": outcome, "report": reference("worker-output/collection.json", raw),
		"diagnostics": reference("worker-output/diagnostics.json", diagnostic)}
	if mode == "wrong-authority" {
		t["report"] = reference("worker-output/collection.json", []byte("different"))
	}
	if attachments {
		bundle := filepath.Join(root, "bundle")
		manifest := strings.Builder{}
		manifest.WriteString("\xef\xbb\xbfLovelyWinInspect 证据清单\r\n\r\n文件\t大小\tSHA256\r\n")
		for _, file := range []struct {
			name string
			raw  []byte
		}{
			{"report.json", raw}, {"export_warnings.json", []byte(`{"warnings":[]}`)},
			{"evidence/中文 空格.txt", []byte("synthetic evidence\n")},
			{"evtx/System.evtx", []byte("synthetic fixture, not native EVTX")},
		} {
			write(filepath.Join(bundle, filepath.FromSlash(file.name)), file.raw)
			ref := reference(file.name, file.raw)
			fmt.Fprintf(&manifest, "%s\t%s\t%s\r\n", file.name, ref["sizeBytes"], ref["sha256"])
		}
		write(filepath.Join(bundle, "manifest_sha256.txt"), []byte(manifest.String()))
		t["bundle"] = row{"relativePath": "worker-output/bundle"}
	}
	frame(t)
	os.Exit(code)
}

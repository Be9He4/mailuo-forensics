#!/usr/bin/env python3
"""Assemble the Windows x64 collector from the pinned Console Worker, offline."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps/collector"
WORKER = "LovelyWinInspectWorker.exe"


def manifest():
    lock = json.loads((ROOT / "baseline.lock.json").read_text(encoding="utf-8"))
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    source, = [s for s in lock["sources"] if s["name"] == "LovelyWinInspect"]
    artifact = lock["offlineWorkerArtifact"]
    if not re.fullmatch(r"[0-9a-f]{64}", artifact["sha256"]) or not re.fullmatch(
        r"[0-9a-f]{40}", source["commit"]
    ):
        raise ValueError("无效的 Worker 锁定摘要或提交")
    return {
        "version": "1.0.0",
        "collectorVersion": version,
        "worker": dict(file=WORKER, sha256=artifact["sha256"], upstreamCommit=source["commit"]),
    }, ROOT / artifact["path"]


def verify_worker(path, expected):
    if not path.is_file() or path.is_symlink():
        raise ValueError(f"缺少锁定的 Windows Worker：{path}；可用 --manifest-only 检查锁定清单")
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != expected:
            raise ValueError("Worker SHA-256 与 baseline.lock.json 不匹配")
        file.seek(0)
        dos = file.read(64)
        if len(dos) != 64 or dos[:2] != b"MZ":
            raise ValueError("锁定文件不是 Windows PE")
        file.seek(struct.unpack_from("<I", dos, 60)[0])
        pe = file.read(96)
        # COFF machine AMD64; optional header PE32+, Windows Console subsystem.
        if (len(pe) != 96 or pe[:6] != b"PE\0\0\x64\x86"
                or pe[24:26] != b"\x0b\x02" or pe[92:94] != b"\x03\x00"):
            raise ValueError("锁定文件不是 Windows x64 Console PE")


def build_payload(staged, worker, content):
    """Build only the collector allowlist. Caller owns the empty private directory."""
    raw = json.dumps(content, ensure_ascii=False, indent=2) + "\n"
    env = dict(os.environ, GOOS="windows", GOARCH="amd64", CGO_ENABLED="0", GOFLAGS="",
               GOTOOLCHAIN="local", GOPROXY="off", GOSUMDB="off", GOWORK="off")
    target = staged / WORKER
    shutil.copyfile(worker, target)
    verify_worker(target, content["worker"]["sha256"])
    subprocess.run(["go", "build", "-trimpath", "-buildvcs=false",
                    "-o", str(staged / "MailuoCollector.exe"), "."],
                   cwd=APP, env=env, check=True)
    (staged / "collector-manifest.json").write_text(raw, encoding="utf-8")
    for source in (ROOT / "LICENSE", ROOT / "THIRD_PARTY_NOTICES.md", APP / "README.md"):
        shutil.copyfile(source, staged / source.name)
    shutil.copyfile(ROOT / "third-party/LovelyWinInspect/LICENSE", staged / "LICENSE.LovelyWinInspect")
    goroot = Path(subprocess.check_output(["go", "env", "GOROOT"], cwd=APP, env=env, text=True).strip())
    shutil.copyfile(goroot / "LICENSE", staged / "LICENSE.Go")
    if (goroot / "PATENTS").is_file():
        shutil.copyfile(goroot / "PATENTS", staged / "PATENTS.Go")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest-only", action="store_true", help="只打印锁定清单，不复制或构建")
    parser.add_argument("--worker", type=Path, help="锁定 Worker 的替代位置（仍必须匹配 SHA-256）")
    parser.add_argument("--out", type=Path, default=ROOT / "dist/collector-win32-x64")
    args = parser.parse_args()
    content, default = manifest()
    raw = json.dumps(content, ensure_ascii=False, indent=2) + "\n"
    if args.manifest_only:
        print(raw, end="")
        return
    worker = (args.worker or default).absolute()
    verify_worker(worker, content["worker"]["sha256"])
    final = args.out.absolute()
    archive = final.with_suffix(final.suffix + ".zip")
    if os.path.lexists(final) or os.path.lexists(archive):
        raise ValueError(f"发布目录或 ZIP 已存在：{final}")
    final.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".collector-release-", dir=final.parent) as temp:
        staged = Path(temp) / final.name
        staged.mkdir()
        build_payload(staged, worker, content)
        staged_zip = Path(temp) / archive.name
        with zipfile.ZipFile(staged_zip, mode="x", compression=zipfile.ZIP_DEFLATED) as out:
            for file in sorted(staged.iterdir()):
                out.write(file, f"{final.name}/{file.name}")
        final.mkdir()  # Exclusive reservation; never merge into an existing release.
        try:
            with archive.open("xb") as output, staged_zip.open("rb") as source:
                shutil.copyfileobj(source, output)
            for file in staged.iterdir():
                file.rename(final / file.name)
        except Exception:
            print(f"发布不完整，请核查本次输出：{final} / {archive}", file=sys.stderr)
            raise
    print(json.dumps({"directory": str(final), "zip": str(archive), "manifest": content}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))

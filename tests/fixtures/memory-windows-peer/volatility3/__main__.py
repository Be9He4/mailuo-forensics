"""Launch the existing CLI peer without relying on a Windows shebang."""
import os
from pathlib import Path
import subprocess
import sys
import time

args = sys.argv[1:]
if args[:6] != ["--offline", "--parallelism", "off", "-q", "-r", "json"]:
    sys.exit(77)

# The deliberately waiting fixture runs in this process, so cancellation
# tests exercise the actual process handle without leaving a child behind.
if len(args) == 13 and args[10] == "-f":
    fixture = Path(args[11])
    fixtures = Path(os.environ["MAILUO_TEST_MEMORY_ROOT"]).resolve()
    if not fixture.resolve().is_relative_to(fixtures) or fixture.stat().st_size > 4096:
        sys.exit(80)
    if fixture.read_bytes() == b"EX05-PEER-FIXTURE WAIT":
        Path("peer-running").write_text(str(os.getpid()), encoding="ascii")
        while True:
            time.sleep(1)

peer = Path(__file__).resolve().parents[2] / "memory-volatility-peer.mjs"
sys.exit(subprocess.run([os.environ["MAILUO_TEST_MEMORY_NODE"], str(peer), *args],
                        check=False, timeout=10).returncode)

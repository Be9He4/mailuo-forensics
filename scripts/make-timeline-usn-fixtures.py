"""Build only the existing self-owned NTFS journal fixtures needed by the desktop replay."""
from pathlib import Path
import runpy
import sys

scripts = Path(__file__).resolve().parent
helpers = runpy.run_path(str(scripts / 'make-lc-forensic-fixtures.py'))
window = runpy.run_path(str(scripts / 'verify-lc-usn-window.py'))
root = Path(sys.argv[1]).resolve(strict=True)
helpers['make_ntfs'](root)
cap = window['WINDOW']
window['make_nonresident_journal'](
    root / 'truncated-usn.img', (root / 'no-j-stream.img').read_bytes(), 0,
    cap // window['SECTOR'] + 1,
    [(0, window['make_v3']('first-v3.txt', 0, 1_700_000_020)),
     (cap, helpers['usn_v2']('outside-window.txt', cap, 0x100, 1_700_000_021))],
    helpers,
)

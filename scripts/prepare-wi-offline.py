"""Replay both candidate patches from the pinned source into a new private tree."""
import argparse
import json
import shutil
import subprocess
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATCHES = ('wi-event-diagnostics.patch', 'wi-offline-event-file.patch')


def prepare(copy_cache=False):
    previous = json.loads((ROOT / 'artifacts/wi-candidate-work.json').read_text(encoding='utf-8-sig'))
    work = ROOT / '.work/native-candidates' / str(uuid.uuid4())
    source = work / 'source'
    pinned = ROOT / 'third-party/LovelyWinInspect'
    shutil.copytree(pinned, source, ignore=shutil.ignore_patterns('target', '.git'))
    for name in PATCHES:
        patch = ROOT / 'third-party/candidate-patches' / name
        subprocess.run(['git', 'apply', '--check', str(patch)], cwd=source, check=True)
        subprocess.run(['git', 'apply', str(patch)], cwd=source, check=True)
    assert (source / 'Cargo.lock').read_bytes() == (pinned / 'Cargo.lock').read_bytes()
    if copy_cache:
        shutil.copytree(Path(previous['root']) / 'target', work / 'target')
    return dict(root=str(work), source=str(source), previous=previous, newCollectionExecuted=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--copy-build-cache', action='store_true')
    args = parser.parse_args()
    meta = prepare(args.copy_build_cache)
    (ROOT / 'artifacts/wi-offline-work.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')

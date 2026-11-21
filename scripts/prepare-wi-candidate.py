"""Replay candidate patch in an independent source copy; never rebuild the fixed artifact."""
import argparse, hashlib, json, shutil, subprocess, uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--receipt', type=Path, default=ROOT/'artifacts/wi-candidate-work.json')
    args=parser.parse_args()
    source=ROOT/'third-party/LovelyWinInspect'
    work=ROOT/'.work/native-candidates'/str(uuid.uuid4());work.mkdir(parents=True)
    destination=work/'source'
    shutil.copytree(source,destination,ignore=shutil.ignore_patterns('target','.git'))
    patch=ROOT/'third-party/candidate-patches/wi-event-diagnostics.patch'
    subprocess.run(['git','apply','--check',str(patch)],cwd=destination,check=True)
    subprocess.run(['git','apply',str(patch)],cwd=destination,check=True)
    lock=lambda p:hashlib.sha256((p/'Cargo.lock').read_bytes()).hexdigest()
    assert lock(source)==lock(destination)
    result=dict(root=str(work),source=str(destination),patchSha256=hashlib.sha256(patch.read_bytes()).hexdigest(),cargoLockSha256=lock(source),candidateOnly=True,newCollectionExecuted=False)
    args.receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result))
if __name__=='__main__':main()

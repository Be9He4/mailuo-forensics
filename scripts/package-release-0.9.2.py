"""Package 0.9.2 source and allowlisted verification; no private host data."""
from pathlib import Path
import hashlib,json,zipfile,subprocess,sys,sqlite3
ROOT=Path(__file__).resolve().parents[1]
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()
def load(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def main():
    a=ROOT/'artifacts'; old=load(a/'delivery-0.9.1.json');previous={}
    for k in ['source','verification']:
        p=Path(old[k]['path']);assert sha(p)==old[k]['sha256'];previous[p.name]=sha(p)
    binaries={}
    for key,path in {'cliSha256':'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe','dokanSha256':'third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll','wininspectSha256':'third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe'}.items():
        binaries[key]=sha(ROOT/path);assert binaries[key]==old[key]
    with zipfile.ZipFile(old['source']['path']) as z:
        for name in ['baseline.lock.json','pnpm-lock.yaml']:assert z.read('mailuo-forensics/'+name)==(ROOT/name).read_bytes()
    reports=['collection-0.9.2-live-desktop.json','evtx-0.9.2-audit.json','wi-0.9.2-children-review.json','gui-0.9.2-acceptance.json','collection-0.9.2-result-link.json','delivery-0.9.2-private-desktop.json','delivery-0.9.2-synthetic.json','delivery-0.9.2-synthetic-desktop.json','collection-0.9.2-synthetic-desktop.json','native-app-0.9.2-verification.json','patch-0.9.2-verification.json']
    for name in reports:assert load(a/name)['passed'],name
    log=(a/'check-0.9.2-final.log').read_text(encoding='utf-8-sig');assert '129 passed' in log and '1 skipped' in log and 'built in' in log
    final=dict(passed=True,version='0.9.2',date='2026-10-29',reports=reports,selfTests=dict(passed=129,skipped=1,files=22),nativeTests=dict(wininspect=34),schemaVersion=7,p0P1OverallAccepted=False,evtx=load(a/'evtx-0.9.2-audit.json'),gui=load(a/'gui-0.9.2-acceptance.json'),baselineUnchanged=True,originalBinariesUnchanged=True,**binaries)
    (a/'final-0.9.2-verification.json').write_text(json.dumps(final,ensure_ascii=False,indent=2),encoding='utf-8')
    source=ROOT.parent/'mailuo-forensics-0.9.2-final-source.zip'
    subprocess.run([sys.executable,str(ROOT/'scripts/package-source.py'),str(source)],check=True,capture_output=True)
    with zipfile.ZipFile(source) as z:
        assert z.testzip() is None
        sourcefiles=json.loads(z.read('mailuo-forensics/SOURCE_MANIFEST.json'))['files']
        for name,h in sourcefiles.items():assert sha(ROOT/name)==h==hashlib.sha256(z.read('mailuo-forensics/'+name)).hexdigest()
    selected=[a/n for n in reports+['final-0.9.2-verification.json','check-0.9.2-final.log','doctor-0.9.2.log','native-wi-0.9.2-tests.log','native-app-0.9.2.log','collection-0.9.2-synthetic.log','delivery-0.9.2-synthetic.log','delivery-0.9.2-desktop.log','delivery-0.9.2-private-desktop.log','patch-0.9.2.log','gui-lc-0.9.2-build-fe.log','gui-lc-0.9.2-native-build.log','gui-lc-0.9.2-isolated-build.log']]
    selected += [ROOT/'docs'/n for n in ['PLAN-0.9.2-ACCEPTANCE.md','P0-P1-REVIEW-0.9.2.md','IMPLEMENTATION-0.9.2.md','REVIEW-0.9.2.md']]
    vf={p.relative_to(ROOT).as_posix():dict(bytes=p.stat().st_size,sha256=sha(p)) for p in selected}
    verification=ROOT.parent/'mailuo-forensics-0.9.2-verification.zip'
    with zipfile.ZipFile(verification,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for p in selected:z.write(p,p.relative_to(ROOT).as_posix())
        z.writestr('VERIFICATION_MANIFEST.json',json.dumps(vf,indent=2))
    with zipfile.ZipFile(verification) as z:
        assert z.testzip() is None
        for n,h in vf.items():assert len(z.read(n))==h['bytes'] and hashlib.sha256(z.read(n)).hexdigest()==h['sha256']==sha(ROOT/n)
    live=load(a/'collection-0.9.2-live-desktop.json');dbpath=ROOT/'.work'/live['privateRunId']/'workspace/workspace.sqlite'
    with sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True) as db:hosts=[json.loads(r[0])['hostname'].encode() for r in db.execute('SELECT record FROM acquisitions')]
    for p in [source,verification]:
        with zipfile.ZipFile(p) as z:
            for n in z.namelist():
                assert not {'.work','.tools','node_modules','target','__pycache__'}.intersection(Path(n).parts)
                assert not n.endswith(('.evtx','.sqlite'))
                assert all(h not in z.read(n) for h in hosts)
    for n,h in previous.items():assert sha(ROOT.parent/n)==h
    delivery=dict(version='0.9.2',date='2026-10-29',source=dict(path=str(source),bytes=source.stat().st_size,files=len(sourcefiles),sha256=sha(source)),verification=dict(path=str(verification),bytes=verification.stat().st_size,files=len(vf)+1,sha256=sha(verification)),**binaries,previousArchivesUnchanged=previous,crcChecksPassed=True,manifestMatchesWorkingFiles=True,privateCaptureExcluded=True,privateHostIdentityFieldsExcluded=True,p0P1OverallAccepted=False)
    (a/'delivery-0.9.2.json').write_text(json.dumps(delivery,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps(delivery))
if __name__=='__main__':main()

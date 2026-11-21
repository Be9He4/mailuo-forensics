"""Freeze the 0.9.5 incremental evidence; explicitly does not accept the overall goal."""
from pathlib import Path
import hashlib,json,zipfile,subprocess,sqlite3,sys
ROOT=Path(__file__).resolve().parents[1]
VERSION='0.9.5'
def load(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()
def main():
    artifacts=ROOT/'artifacts';old=load(artifacts/'delivery-0.9.4.json')
    assert load(ROOT/'package.json')['version']==VERSION
    previous={}
    for receipt_name in ['wi-query-audit-package-20261030.json','wi-event-projection-package-20261030.json','wi-saved-event-fields-package-20261030.json']:
        receipt=load(artifacts/receipt_name);assert sha(Path(receipt['path']))==receipt['sha256'];previous[Path(receipt['path']).name]=receipt['sha256']
    for kind in ['source','verification']:
        path=Path(old[kind]['path']);assert sha(path)==old[kind]['sha256'];previous[path.name]=sha(path)
    for name,expected in old['previousArchivesUnchanged'].items():assert sha(ROOT.parent/name)==expected;previous[name]=expected
    binaries={}
    for key,path in {'cliSha256':'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe','dokanSha256':'third-party/LovelyCarve/src-tauri/target/debug/dokan2.dll','wininspectSha256':'third-party/LovelyWinInspect/target/release/LovelyWinInspect.exe'}.items():
        binaries[key]=sha(ROOT/path);assert binaries[key]==old[key]
    with zipfile.ZipFile(old['source']['path']) as archive:
        for name in ['baseline.lock.json','pnpm-lock.yaml']:assert archive.read('mailuo-forensics/'+name)==(ROOT/name).read_bytes()
    reports=['delivery-0.9.5-synthetic.json','delivery-0.9.5-synthetic-desktop.json','delivery-0.9.5-private.json','delivery-0.9.5-private-desktop.json','evtx-0.9.5-audit.json','evtx-complete-read-0.9.3.json','patch-0.9.5-verification.json']
    for name in reports:assert load(artifacts/name)['passed'],name
    log=(artifacts/'check-0.9.5-final.log').read_text(encoding='utf-8-sig');assert '147 passed' in log and '1 skipped' in log and '23 passed' in log and 'built in' in log and 'Module boundaries verified' in log
    assert '1 failed | 2 passed' in (artifacts/'delivery-final-cancel-red.log').read_text(encoding='utf-8-sig')
    assert '3 passed' in (artifacts/'delivery-final-cancel-green.log').read_text(encoding='utf-8-sig')
    complete=load(artifacts/'evtx-complete-read-0.9.3.json');assert complete['fullyReadChannels']==3 and complete['allExportedRecordsXmlParsed'] and complete['recordCountsMatch'] and complete['wrongChannelRejected'] and complete['truncatedWorkCopyRejected'] and not complete['newHostCollectionExecuted']
    final=dict(version=VERSION,date='2026-10-30',scopedChecksPassed=True,goalStatus='active',overallGoalAchieved=False,p0P1OverallAccepted=False,reports=reports,priorScopedAudits=['wi-query-branches-20261030.json','wi-event-projection-20261030.json','wi-saved-event-fields-20261030.json'],finalProgressCancellationFixed=True,goalEndScopeAwaitingUserClarification=True,fixedCollectorLimitationsDisclosed=True,nativeDefectsRepaired=False,selfTests=dict(files=23,passed=147,skipped=1),newSemanticOracleTests=0,newProductRegressionTests=2,newHostCollectionExecuted=False,schemaVersion=7,nativeRebuilt=False,nativeTests=dict(rerun=False,previousVersion='0.9.2',previousPassed=34),baselineUnchanged=True,**binaries,completionAudit='docs/ACCEPTANCE-GATES-0.9.5.md',externalConditions=['dedicated other Windows/Server test environments','authorized administrator environment','Windows-created real 4Kn test samples'],remainingInternalWork=['per-source/failure-branch differential verification','fixed native query/read/error-filter and BITS semantics remain unrepaired','full native GUI/release/distribution and format/performance matrices'])
    (artifacts/'final-0.9.5-verification.json').write_text(json.dumps(final,ensure_ascii=False,indent=2),encoding='utf-8')
    source=ROOT.parent/f'mailuo-forensics-{VERSION}-final-source.zip'
    subprocess.run([sys.executable,str(ROOT/'scripts/package-source.py'),str(source)],check=True,capture_output=True)
    with zipfile.ZipFile(source) as archive:
        assert archive.testzip() is None
        sourcefiles=json.loads(archive.read('mailuo-forensics/SOURCE_MANIFEST.json'))['files']
        assert set(archive.namelist())=={'mailuo-forensics/'+n for n in sourcefiles}|{'mailuo-forensics/SOURCE_MANIFEST.json'}
        for name,h in sourcefiles.items():assert h==sha(ROOT/name)==hashlib.sha256(archive.read('mailuo-forensics/'+name)).hexdigest()
    selected=[artifacts/n for n in reports+['final-0.9.5-verification.json','check-0.9.5-final.log','delivery-0.9.5-synthetic.log','delivery-0.9.5-synthetic-desktop.log','delivery-0.9.5-private.log','delivery-0.9.5-private-desktop.log','evtx-complete-read-0.9.3.log','evtx-result-0.9.5-audit.log','patch-0.9.5.log','delivery-final-cancel-regression.json']]
    selected += [artifacts/n for n in ['wi-query-branches-20261030.json','wi-event-projection-20261030.json','wi-saved-event-fields-20261030.json']]
    selected += [ROOT/'docs'/n for n in ['IMPLEMENTATION-0.9.5.md','ACCEPTANCE-SCOPE-AUDIT-0.9.5.md','ACCEPTANCE-GATES-0.9.5.md']]
    manifest={p.relative_to(ROOT).as_posix():dict(bytes=p.stat().st_size,sha256=sha(p)) for p in selected}
    verification=ROOT.parent/f'mailuo-forensics-{VERSION}-verification.zip'
    with zipfile.ZipFile(verification,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
        for p in selected:archive.write(p,p.relative_to(ROOT).as_posix())
        archive.writestr('VERIFICATION_MANIFEST.json',json.dumps(manifest,indent=2))
    with zipfile.ZipFile(verification) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist())==set(manifest)|{'VERIFICATION_MANIFEST.json'}
        for name,entry in manifest.items():
            data=archive.read(name);assert len(data)==entry['bytes'] and hashlib.sha256(data).hexdigest()==entry['sha256']==sha(ROOT/name)
    # Inspect only read-only case metadata for the private identity exclusion check.
    live=load(artifacts/'collection-0.9.2-live-desktop.json');dbpath=ROOT/'.work'/live['privateRunId']/'workspace/workspace.sqlite'
    with sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True) as db:
        hosts=[json.loads(row[0])['hostname'].encode('utf-8') for row in db.execute('SELECT record FROM acquisitions')]
        assert db.execute('SELECT count(*) FROM collection_jobs').fetchone()[0]==1
    for path in [source,verification]:
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                assert not {'.work','.tools','node_modules','target','__pycache__','collection-runs'}.intersection(Path(name).parts)
                assert not name.endswith(('.evtx','.sqlite'))
                assert all(h not in archive.read(name) for h in hosts)
    for name,h in previous.items():assert sha(ROOT.parent/name)==h
    delivery=dict(version=VERSION,date='2026-10-30',source=dict(path=str(source),bytes=source.stat().st_size,files=len(sourcefiles),sha256=sha(source)),verification=dict(path=str(verification),bytes=verification.stat().st_size,files=len(manifest)+1,sha256=sha(verification)),**binaries,previousArchivesUnchanged=previous,crcChecksPassed=True,manifestMatchesWorkingFiles=True,privateCaptureExcluded=True,privateHostIdentityFieldsExcluded=True,goalStatus='active',overallGoalAchieved=False,p0P1OverallAccepted=False)
    (artifacts/'delivery-0.9.5.json').write_text(json.dumps(delivery,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps(delivery))
if __name__=='__main__':main()

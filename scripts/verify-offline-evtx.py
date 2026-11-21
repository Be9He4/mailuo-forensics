"""Real Windows file-query differential; private XML only, no live channels."""
from pathlib import Path
import argparse,json,sqlite3,hashlib,shutil,subprocess,xml.etree.ElementTree as ET,uuid,platform
ROOT=Path(__file__).resolve().parents[1]
def load(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def canonical(s):
    def node(e):return (e.tag,tuple(sorted(e.attrib.items())),e.text if not list(e) or (e.text and e.text.strip()) else None,tuple(node(c) for c in e))
    return node(ET.fromstring(s))
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--saved-copies',type=Path,help='Use only prior verified working copies, not the original sources')
    parser.add_argument('--receipt-dir',type=Path,default=ROOT/'artifacts')
    args=parser.parse_args()
    meta=load(ROOT/'artifacts/wi-offline-work.json');exe=Path(meta['root'])/'target/release/LovelyWinInspect.exe';assert exe.is_file()
    candidate_sha=sha(exe)
    build=load(ROOT/'artifacts/wi-offline-build.json')
    assert build['candidateBuilt'] and build['binarySha256']==candidate_sha
    run=ROOT/'.work'/('offline-evtx-'+str(uuid.uuid4()));run.mkdir()
    if args.saved_copies:
        sources=[(Path(a['copy']).resolve(),a['sha256']) for a in load(args.saved_copies)['originals']]
        assert all(p.is_relative_to(ROOT/'.work') for p,_ in sources), 'Expected verified workspace copies'
    else:
        prior=load(ROOT/'artifacts/collection-0.9.2-live-desktop.json');workspace=ROOT/'.work'/prior['privateRunId']/'workspace/workspace.sqlite'
        db=sqlite3.connect(workspace.as_uri()+'?mode=ro',uri=True)
        bundle=json.loads(db.execute('select record from acquisition_bundles').fetchone()[0])
        attachments=[json.loads(row[0]) for row in db.execute('select record from acquisition_attachments')];db.close()
        sources=[(Path(bundle['sourcePath'])/a['relativePath'],a['actualSha256']) for a in attachments if a['relativePath'].startswith('evtx/') and a['status']=='verified']
    assert len(sources)==3
    results=[]; originals=[];counter=0
    def candidate(path,xpath,maximum):
        nonlocal counter
        counter+=1;output=run/f'native-{counter}.json'
        process=subprocess.run([str(exe),'--verify-event-file',str(path),'--xpath',xpath,'--max',str(maximum),'--output',str(output)],capture_output=True,timeout=120)
        return process.returncode,load(output) if output.is_file() else None
    def oracle(path,xpath):
        nonlocal counter
        counter+=1;output=run/f'oracle-{counter}.json'
        subprocess.run(['pwsh','-NoProfile','-File',str(ROOT/'scripts/read-offline-evtx.ps1'),'-Source',str(path),'-XPath',xpath,'-Output',str(output)],check=True,capture_output=True,timeout=120)
        return load(output)
    for i,(source,expected_sha) in enumerate(sources):
        before=(sha(source),source.stat().st_size,source.stat().st_mtime_ns);assert before[0]==expected_sha
        p=run/f'input-{i}.evtx';shutil.copy2(source,p);assert sha(p)==before[0]
        expected=oracle(p,'*');assert expected['normalEnd'],'source exceeds bounded whole-file validation'
        count=len(expected['xml']);assert count<50000
        code,actual=candidate(p,'*',count+1);assert code==0 and actual['diagnostic']['normal_end'] and not actual['diagnostic']['issues']
        assert actual['parsedCount']==count and len(actual['xml'])==count
        assert [canonical(x) for x in actual['xml']]==[canonical(x) for x in expected['xml']]
        code,empty=candidate(p,'*[System[EventID=0 and EventID=1]]',count+1);assert code==0 and not empty['xml'] and empty['diagnostic']['normal_end']
        if count:
            element=ET.fromstring(expected['xml'][0]);eventid=next(e.text for e in element.iter() if e.tag.endswith('}EventID'))
            query=f'*[System[EventID={eventid}]]';filtered=oracle(p,query);code,actualfilter=candidate(p,query,count+1)
            assert code==0 and [canonical(x) for x in actualfilter['xml']]==[canonical(x) for x in filtered['xml']]
            code,capped=candidate(p,'*',1);assert code==0 and capped['diagnostic']['limit_reached'] and not capped['diagnostic']['normal_end']
        code,badquery=candidate(p,'*[INVALID',count+1);assert code!=0 and badquery and badquery['diagnostic']['issues']
        code,structured=candidate(p,'<QueryList><Query><Select>*</Select></Query></QueryList>',count+1);assert code!=0 and structured is None
        # Real process has exited; exclusive file opens establish no surviving process handle lease.
        for target in [p,*run.glob('native-*.json')]:
            subprocess.run(['pwsh','-NoProfile','-File',str(ROOT/'scripts/assert-exclusive-file.ps1'),'-LiteralPath',str(target)],check=True,capture_output=True)
        assert (sha(source),source.stat().st_size,source.stat().st_mtime_ns)==before
        assert (sha(p),p.stat().st_size,p.stat().st_mtime_ns)==before
        originals.append(dict(path=str(source),copy=str(p),sha256=before[0],bytes=before[1],mtimeNs=str(before[2])))
        results.append(dict(sampleIndex=i,records=count,wholeFile=True,matchingQuery=True,emptyQuery=True,limit=bool(count),invalidXPath=True,structuredQueryRejected=True,fieldsAndDuplicatesMatch=True))
    for name,data in [('truncated',b'ElfFile\x00'),('corrupt',b'NOT_AN_EVTX'*1000)]:
        p=run/(name+'.evtx');p.write_bytes(data);code,result=candidate(p,'*',5);assert code!=0 and result and result['diagnostic']['issues']
    code,result=candidate(run/'absent.evtx','*',5);assert code!=0 and result is None
    for cli_args in [['--verify-event-file'],['--verify-event-files'],['--xpath','*'],['--verify-event-file',str(run/'input-0.evtx'),'--max','0']]:
        assert subprocess.run([str(exe),*cli_args],capture_output=True,timeout=10).returncode!=0
    private=dict(root=str(run),exe=str(exe),results=results,originals=originals)
    (args.receipt_dir/'wi-offline-private.json').write_text(json.dumps(private,indent=2),encoding='utf-8')
    assert sha(exe)==candidate_sha
    environment=dict(platform='win32',build=platform.version(),architecture=platform.machine(),mode='offline-event-file')
    scenarios=[dict(id=f'WI-OFFLINE-EVTX-{i+1}',sampleSha256=original['sha256'],environment=environment,target=dict(kind='candidate',id=build['id'],sha256=candidate_sha),passed=True) for i,original in enumerate(originals)]
    public=dict(format='scenario-receipt-v1',passed=True,kind='windows-offline-event-file',candidateSha256=candidate_sha,scenarios=scenarios,results=results,negativeFiles=True,invalidArgumentsRejected=True,exclusiveOpenAfterExit=True,originalSourcesUnchanged=True,newCollectionExecuted=False,liveChannelsQueried=False,independentParser=False)
    if args.saved_copies: public['verifiedWorkingCopiesOnly']=True
    (args.receipt_dir/'wi-offline-evtx.json').write_text(json.dumps(public,indent=2),encoding='utf-8');print(json.dumps(public))
if __name__=='__main__':main()

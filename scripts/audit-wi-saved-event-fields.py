"""One-way field comparison: saved report System events vs the original exported EVTX.

Private XML/projections only; uses the already validated isolated projection harness.
No collection, live channel query, source update or production native build.
"""
from pathlib import Path
from collections import Counter
import hashlib
import importlib.util
import json
import sqlite3
import subprocess
import uuid

ROOT=Path(__file__).resolve().parents[1]


def load(p):return json.loads(p.read_text(encoding='utf-8-sig'))


def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
    return h.hexdigest()


def canonical(row):return json.dumps(row,ensure_ascii=False,sort_keys=True,separators=(',',':'))


def main():
    prior=load(ROOT/'artifacts/wi-event-projection-20261030.json')
    assert prior['passed'] and prior['isolatedNamedTestsPassed']==55
    # Choose a matching completed harness, not merely a directory with a lock file.
    harnesses=[]
    for p in (ROOT/'.work').glob('wi-event-projection-*'):
        if (p/'tests.log').is_file() and '55 passed; 0 failed' in (p/'tests.log').read_text(encoding='utf-8'):
            if sha(p/'Cargo.lock')==prior['harnessCargoLockSha256']:harnesses.append(p)
    assert harnesses,'Run audit-wi-event-projection.py first'
    harness=max(harnesses,key=lambda p:p.stat().st_mtime)
    # Do not rely on a saved test log alone: rebind each executed source body now.
    spec=importlib.util.spec_from_file_location('wi_projection_audit',ROOT/'scripts/audit-wi-event-projection.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    event=(ROOT/'third-party/LovelyWinInspect/src/collect/eventlog.rs').read_text(encoding='utf-8')
    generated=(harness/'src/eventlog.rs').read_text(encoding='utf-8')
    for name,digest in prior['extractedFunctionSha256'].items():
        body=module.function(event,name)
        assert hashlib.sha256(body.encode()).hexdigest()==digest
        assert module.function(generated,name)==body,name
    assert (harness/'src/model.rs').read_bytes()==(ROOT/'third-party/LovelyWinInspect/src/model.rs').read_bytes()
    util=(ROOT/'third-party/LovelyWinInspect/src/collect/util.rs').read_text(encoding='utf-8')
    for name in ['parse_rfc3339_local','is_suspicious_dir','is_private_ip','is_private_ip_str']:
        assert module.function((harness/'src/util.rs').read_text(encoding='utf-8'),name)==module.function(util,name)
    assert module.function((harness/'src/analysis.rs').read_text(encoding='utf-8'),'cmdline_flags')==module.function((ROOT/'third-party/LovelyWinInspect/src/analysis.rs').read_text(encoding='utf-8'),'cmdline_flags')
    meta=load(ROOT/'artifacts/collection-0.9.2-live-desktop.json')
    private=ROOT/'.work'/meta['privateRunId']
    bundle=load(private/'bundle-audit-input.json')
    source=Path(bundle['sourcePath'])/'evtx/System.evtx'
    before=sha(source)
    work=private/('event-field-diff-'+str(uuid.uuid4()));work.mkdir(exist_ok=False)
    ps=r'''
param([string]$Source,[string]$Output)
$ErrorActionPreference='Stop'
$q=[System.Diagnostics.Eventing.Reader.EventLogQuery]::new($Source,[System.Diagnostics.Eventing.Reader.PathType]::FilePath,'*[System[(EventID=7045 or EventID=7040 or EventID=104 or EventID=6005 or EventID=6006 or EventID=6008)]]')
$q.ReverseDirection=$true
$reader=[System.Diagnostics.Eventing.Reader.EventLogReader]::new($q)
$xml=[System.Collections.Generic.List[string]]::new()
try {
    while ($true) {
        $record=$reader.ReadEvent()
        if ($null -eq $record) {break}
        try {
            if ($record.LogName -ne 'System') {throw 'Wrong channel in exported file'}
            $xml.Add($record.ToXml())
        } finally {$record.Dispose()}
    }
} finally {$reader.Dispose()}
$result=[ordered]@{query=7;xml=@($xml.ToArray())}
[IO.File]::WriteAllText($Output,($result|ConvertTo-Json -Depth 6 -Compress),[Text.UTF8Encoding]::new($false))
'''
    (work/'read-system.ps1').write_text(ps,encoding='utf-8')
    input_path=work/'input-private.json'
    read=subprocess.run(['pwsh','-NoProfile','-File',str(work/'read-system.ps1'),'-Source',str(source),'-Output',str(input_path)],capture_output=True,text=True,encoding='utf-8',errors='replace')
    (work/'read-private.log').write_text(read.stdout+read.stderr,encoding='utf-8')
    assert read.returncode==0,'Exported EVTX reading failed; see private log'
    # Add a separate audit binary to the private project; leave the tested main unchanged.
    (harness/'src/bin').mkdir(exist_ok=True)
    bridge=r'''
#![allow(dead_code)]
#[path="../model.rs"] mod model;
#[path="../analysis.rs"] mod analysis;
mod collect {pub mod util {include!("../util.rs");} pub mod eventlog {include!("../eventlog.rs");}}
fn main() {
    let input=std::fs::read_to_string(std::env::args().nth(1).unwrap()).unwrap();
    let value:serde_json::Value=serde_json::from_str(&input).unwrap();
    let xml=value["xml"].as_array().unwrap().iter().map(|x|x.as_str().unwrap().to_string()).collect();
    let (projected,_)=collect::eventlog::project(value["query"].as_u64().unwrap() as usize,xml,None,1);
    assert!(projected.errors.is_empty());
    std::fs::write(std::env::args().nth(2).unwrap(),serde_json::to_vec(&projected.events).unwrap()).unwrap();
}
'''
    (harness/'src/bin/saved-event-fields.rs').write_text(bridge,encoding='utf-8')
    output=work/'projected-private.json'
    run=subprocess.run(['cargo','run','--offline','--quiet','--manifest-path',str(harness/'Cargo.toml'),'--bin','saved-event-fields','--',str(input_path),str(output)],capture_output=True,text=True,encoding='utf-8',errors='replace')
    (work/'projection-private.log').write_text(run.stdout+run.stderr,encoding='utf-8')
    assert run.returncode==0,'Projection failed; see private log'
    with sqlite3.connect((private/'workspace/workspace.sqlite').as_uri()+'?mode=ro',uri=True) as db:
        raw=db.execute('SELECT raw FROM acquisitions').fetchone()[0]
    report=json.loads(raw)
    expected=[e for e in report['events'] if e['channel']=='System']
    assert expected,'No saved System records; do not report an empty comparison as acceptance'
    observed=Counter(canonical(e) for e in load(output))
    wanted=Counter(canonical(e) for e in expected)
    unmatched=list((wanted-observed).elements())
    # Negative controls mutate private in-memory expected rows, never the report.
    for field in expected[0]:
        altered=dict(expected[0]);altered[field]=999999 if field=='event_id' else 'SYNTHETIC-FIELD-MUTATION'
        assert Counter([canonical(altered)])-observed,'Field mismatch was not detected: '+field
    duplicate=canonical(expected[0])
    assert Counter({duplicate:observed[duplicate]+1})-observed,'Duplicate count mismatch was not detected'
    details=dict(expected=expected,unmatched=[json.loads(x) for x in unmatched],sourceSha256=before,
                 reportRawSha256=hashlib.sha256(raw.encode('utf-8')).hexdigest())
    (work/'field-diff-private.json').write_text(json.dumps(details,ensure_ascii=False,indent=2),encoding='utf-8')
    assert not unmatched,'Saved event differs from EVTX projection; see private field diff'
    assert sha(source)==before,'Original EVTX changed'
    for p,digest in prior['sourceSha256'].items():assert sha(ROOT/'third-party/LovelyWinInspect'/p)==digest
    # No report event body, time, user, host, command or path is included publicly.
    public=dict(date='2026-10-30',kind='saved-system-event-field-differential',passed=True,
                savedEvents=len(report['events']),comparedSavedEvents=len(expected),matchedSavedEvents=len(expected),
                unmatchedSavedEvents=0,uncomparedSavedEvents=len(report['events'])-len(expected),
                comparedChannel='System',comparedEventIds=sorted(set(e['event_id'] for e in expected)),
                allEventRecordFieldsCompared=True,duplicateMultiplicityCompared=True,
                comparisonNegativeControlsPassed=len(expected[0])+1,
                originalEvtxUnchanged=True,productionSourceUnchanged=True,
                newCollectionExecuted=False,liveChannelApiInvoked=False,allChannelsAccepted=False,
                p0P1OverallAccepted=False,limitations=[
                    'One-way membership check: each saved System row matches its EVTX projection, including duplicate count.',
                    'EVTX candidates are selected by event ID without the original sliding time window or query max.',
                    'This does not prove JSON completeness, exact query end time, or absence of silently dropped events.',
                    'Other report channels were not exported successfully and remain outside this field comparison.',
                    'Cargo reuses a private synthetic-query harness and the actual original parser/model/projection.'])
    destination=ROOT/'artifacts/wi-saved-event-fields-20261030.json'
    destination.write_text(json.dumps(public,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(public,ensure_ascii=False))


if __name__=='__main__':main()

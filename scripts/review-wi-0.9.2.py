"""Source-level child items and saved-report links; no live collection or acceptance inference."""
from pathlib import Path
import re,json,hashlib,sqlite3
ROOT=Path(__file__).resolve().parents[1]
WI=ROOT/'third-party/LovelyWinInspect'
def main():
    items=[]
    def add(kind,key,file,line,title,fields=None):
        identity=f'{kind}:{file}:{key}'
        items.append(dict(id='WI-'+hashlib.sha256(identity.encode()).hexdigest()[:16],kind=kind,key=key,source=file,line=line,title=title,reportFields=fields or [],state='inventoried',permissions='current-token; exact prerequisite follows source; not individually established',gap='Source mapping is not per-item runtime acceptance. Empty results and Done stages do not prove coverage.'))
    for file in sorted((WI/'src/collect').glob('*.rs')):
        text=file.read_text(encoding='utf-8');rel=file.relative_to(WI).as_posix()
        for match in re.finditer(r'\b(?:b|builder)\.add\(\s*"([A-Z][A-Z0-9_-]+)"\s*,\s*[^,]+,\s*"([^"]+)"',text):
            key,title=match.groups()
            if not any(i['kind']=='baseline-check' and i['key']==key and i['source']==rel for i in items):add('baseline-check',key,rel,text.count('\n',0,match.start())+1,title,['baseline'])
        if file.name in {'baseline.rs','baseline_ext.rs'}:
            for match in re.finditer(r'"((?:ACC|AUD|LOG|SEC|NET|SYS|DEF|RDP|SRV)-\d+)"',text):
                key=match[1]
                if not any(i['kind']=='baseline-check' and i['key']==key for i in items):add('baseline-check',key,rel,text.count('\n',0,match.start())+1,'loop/table-defined baseline ID; see source tuple',['baseline'])
        for match in re.finditer(r'(?m)^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)',text):
            add('collector-function',match[1],rel,text.count('\n',0,match.start())+1,match[1])
        for name in sorted(set(re.findall(r'PersistKind::(\w+)',text))): add('persistence-kind',name,rel,next(n for n,l in enumerate(text.splitlines(),1) if 'PersistKind::'+name in l),name,['persistence'])
    for area in ['actions.rs','report.rs']:
        text=(WI/'src'/area).read_text(encoding='utf-8')
        for m in re.finditer(r'(?m)^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)',text):add('action-or-export',m[1],'src/'+area,text.count('\n',0,m.start())+1,m[1])
    ui=[]
    for file in sorted((WI/'src/ui').glob('*.rs')):
        for n,line in enumerate(file.read_text(encoding='utf-8').splitlines(),1):
            if re.search(r'actions::\w+|\.on_click\(|\.on_action\(',line):ui.append(dict(source=file.relative_to(WI).as_posix(),line=n,text=line.strip(),state='inventoried',gap='Callback presence is not a tested action; no disposition executed.'))
    meta=json.loads((ROOT/'artifacts/collection-0.9.2-live-desktop.json').read_text());root=ROOT/'.work'/meta['privateRunId']
    with sqlite3.connect((root/'workspace/workspace.sqlite').as_uri()+'?mode=ro',uri=True) as db:report=json.loads(db.execute('SELECT raw FROM acquisitions').fetchone()[0])
    # Only match existing baseline IDs, never infer a successful check from function completion.
    mapping=[]
    for row in report['baseline']:
        key=row.get('id');matches=[i['id'] for i in items if i['kind']=='baseline-check' and i['key']==key]
        mapping.append(dict(reportId=key,sourceIds=matches,status=row.get('status'),unresolved=not bool(matches)))
    eventsource=(WI/'src/collect/eventlog.rs').read_text(encoding='utf-8').splitlines()
    errorlinks=[]
    for error in report['errors']:
        channel=error.split(':',1)[0].removeprefix('日志: ').strip()
        sites=[n for n,line in enumerate(eventsource,1) if '"'+channel+'"' in line]
        errorlinks.append(dict(error=error,source='src/collect/eventlog.rs',queryErrorLine=50,channel=channel,candidateCallLines=sites,ambiguous=len(sites)!=1))
    gaps=[]
    analysis=(WI/'src/analysis.rs').read_text(encoding='utf-8')
    labels=dict((title,key) for key,title in re.findall(r'\("([A-Z]+-\d+)",\s*"([^"]+)"\)',analysis))
    for gap in report['log_gaps']:
        label=gap.split(':',1)[0];gaps.append(dict(gap=gap,baselineId=labels.get(label),source='src/analysis.rs',sourceRole='baseline-derived gap, not EvtExportLog error'))
    (root/'source-report-links-private.json').write_text(json.dumps(dict(baseline=mapping,errors=errorlinks,logGaps=gaps),ensure_ascii=False,indent=2),encoding='utf-8')
    result=dict(version='0.9.2',items=items,uiCallbacks=ui,limitations=['Dynamic check IDs and loop-generated branches need explicit expansion; unresolved report IDs remain unaccepted.','Each collector function may contain multiple source and failure branches; mapping is not complete per-branch acceptance.','No GUI disposition, elevation, other Windows or real 4Kn acceptance.'])
    (ROOT/'docs/generated/wi-children-0.9.2.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    public=dict(passed=True,sourceItems=len(items),baselineSourceItems=sum(i['kind']=='baseline-check' for i in items),callbacks=len(ui),reportedBaseline=len(mapping),mappedBaseline=sum(not m['unresolved'] for m in mapping),unresolvedBaseline=sum(m['unresolved'] for m in mapping),allSubitemsAccepted=False,errors=len(report['errors']),logGaps=len(report['log_gaps']),errorSourceAttribution={'queryErrorBranch':len(errorlinks),'uniqueCallsites':sum(not e['ambiguous'] for e in errorlinks),'gapBaselineIds':sum(bool(g['baselineId']) for g in gaps)},observableGap='Option/empty fallbacks and stage Done do not certify per-item completion')
    (ROOT/'artifacts/wi-0.9.2-children-review.json').write_text(json.dumps(public,indent=2),encoding='utf-8');print(json.dumps(public))
if __name__=='__main__':main()

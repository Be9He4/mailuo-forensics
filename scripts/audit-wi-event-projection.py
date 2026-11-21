"""Exercise unmodified WI event parsing/projection with synthetic query responses.

Runs offline in a new private Cargo project; never invokes Windows APIs or collector.
Original source/model/helper bodies are copied verbatim, and hashed before/after.
"""
from pathlib import Path
import hashlib
import json
import re
import sqlite3
import subprocess
import tomllib
import uuid
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
WI = ROOT / 'third-party/LovelyWinInspect'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def function(text, name):
    match = re.search(r'(?m)^(?:pub )?fn ' + name + r'\(', text)
    assert match, name
    end = re.search(r'(?m)^}', text[match.start():])
    assert end, name
    return text[match.start():match.start()+end.end()]


def fixture(event_id, channel, data=None, raw=None, user_data=None):
    fields = ''.join('<Data Name="'+escape(k)+'">'+escape(v)+'</Data>' for k, v in (data or {}).items())
    fields += ''.join('<Data>'+escape(v)+'</Data>' for v in (raw or []))
    custom = '<UserData><Synthetic>'+''.join('<'+k+'>'+escape(v)+'</'+k+'>' for k,v in (user_data or {}).items())+'</Synthetic></UserData>' if user_data else ''
    return f'<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System><EventID>{event_id}</EventID><Level>3</Level><Channel>{escape(channel)}</Channel><TimeCreated SystemTime="2026-01-02T03:04:05.1234567Z"/></System><EventData>{fields}</EventData>{custom}</Event>'


def main():
    names = ['src/collect/eventlog.rs','src/model.rs','src/collect/util.rs','src/analysis.rs','Cargo.lock']
    source_hashes = {p:sha(WI/p) for p in names}
    event = (WI/names[0]).read_text(encoding='utf-8')
    util = (WI/names[2]).read_text(encoding='utf-8')
    analysis = (WI/names[3]).read_text(encoding='utf-8')
    work = ROOT/'.work'/('wi-event-projection-'+str(uuid.uuid4()))
    (work/'src').mkdir(parents=True,exist_ok=False)
    versions = {p['name']:p['version'] for p in tomllib.loads((WI/'Cargo.lock').read_text())['package'] if p['name'] in ['serde','serde_json','chrono','roxmltree']}
    manifest = '[package]\nname="wi-event-projection-audit"\nversion="0.0.0"\nedition="2024"\n[dependencies]\n'
    manifest += f'serde = {{version="={versions["serde"]}", features=["derive"]}}\nserde_json="={versions["serde_json"]}"\nroxmltree="={versions["roxmltree"]}"\nchrono={{version="={versions["chrono"]}",default-features=false,features=["clock","std","serde"]}}\n'
    (work/'Cargo.toml').write_text(manifest,encoding='utf-8')
    (work/'src/model.rs').write_bytes((WI/'src/model.rs').read_bytes())
    helpers = '\n'.join(function(util,n) for n in ['parse_rfc3339_local','is_suspicious_dir','is_private_ip','is_private_ip_str'])
    (work/'src/util.rs').write_text('use chrono::{DateTime,Local};\nuse crate::model::Time;\n'+helpers,encoding='utf-8')
    (work/'src/analysis.rs').write_text('use crate::model::Severity;\n'+function(analysis,'cmdline_flags'),encoding='utf-8')
    raw = event[event.index('#[derive(Debug, Default, Clone)]'):event.index('struct EvtHandle')]
    functions = ['parse_xml','time_filter','ids_xpath','logon_type_label','title_of','is_noise_account','ip_clean','collect','task_command']
    extracted = {n:function(event,n) for n in functions}
    seam = r'''
use std::cell::RefCell;
#[derive(Default)] struct State { calls:Vec<serde_json::Value>, selected:usize, xml:Vec<String>, error:Option<String> }
thread_local! { static STATE:RefCell<State>=RefCell::new(State{selected:usize::MAX,..Default::default()}); }
pub fn query(channel:&str,xpath:&str,max:usize)->Result<Vec<RawEvent>,String> {
    STATE.with(|state| { let mut s=state.borrow_mut(); let index=s.calls.len();
        s.calls.push(serde_json::json!({"ordinal":index,"channel":channel,"xpath":xpath,"max":max}));
        if s.selected!=index {return Ok(Vec::new());}
        if let Some(error)=&s.error {return Err(format!("{channel}: {error}"));}
        Ok(s.xml.iter().filter_map(|x|parse_xml(x)).collect())
    })
}
pub fn project(selected:usize,xml:Vec<String>,error:Option<String>,days:u32)->(EventCollection,Vec<serde_json::Value>) {
    STATE.with(|s|*s.borrow_mut()=State{selected,xml,error,..Default::default()});
    let result=collect(days); let calls=STATE.with(|s|s.borrow().calls.clone()); (result,calls)
}
'''
    native = 'use std::collections::HashMap;\nuse super::util::parse_rfc3339_local;\nuse crate::model::{EventRecord,Severity,Tactic,Time};\n'+raw
    native += '\npub struct EventCollection {pub events:Vec<EventRecord>,pub errors:Vec<String>}\n'+seam+'\n'+'\n'.join(extracted.values())
    (work/'src/eventlog.rs').write_text(native,encoding='utf-8')
    # Independent expected projections; only synthetic identities/paths/content.
    cases = [
        ('security_logon',4624,'Security',{'TargetUserName':'AuditUser','TargetDomainName':'AUDIT','LogonType':'10','IpAddress':'::ffff:192.0.2.10'},None,None,{'channel':'Security','event_id':4624,'user':'AUDIT\\AuditUser','source_ip':'192.0.2.10','severity':'Info','tactic':'InitialAccess'}),
        ('security_failed_logon',4625,'Security',{'TargetUserName':'AuditUser','TargetDomainName':'AUDIT','LogonType':'3','IpAddress':'127.0.0.1'},None,None,{'event_id':4625,'source_ip':'','severity':'Low','tactic':'CredentialAccess'}),
        ('security_audit_clear',1102,'Security',None,None,{'SubjectUserName':'AuditUser','SubjectDomainName':'AUDIT'},{'event_id':1102,'user':'AUDIT\\AuditUser','severity':'Critical','tactic':'DefenseEvasion'}),
        ('security_process',4688,'Security',{'NewProcessName':'C:\\Temp\\audit.exe','ParentProcessName':'C:\\Windows\\explorer.exe','CommandLine':'audit'},None,None,{'event_id':4688,'process':'C:\\Temp\\audit.exe','severity':'Medium','tactic':'Execution'}),
        ('security_share',5140,'Security',{'ShareName':'\\\\AUDIT\\ADMIN$','IpAddress':'192.0.2.10'},None,None,{'event_id':5140,'source_ip':'192.0.2.10','severity':'Medium','tactic':'LateralMovement'}),
        ('rdp_client',1024,'Microsoft-Windows-TerminalServices-RDPClient/Operational',{'Value':'audit.example'},None,None,{'channel':'RDP','event_id':1024,'detail':'目标: audit.example','tactic':'LateralMovement'}),
        ('winrm',91,'Microsoft-Windows-WinRM/Operational',{'resourceUri':'synthetic-uri'},None,None,{'channel':'WinRM','event_id':91,'detail':'synthetic-uri','tactic':'LateralMovement'}),
        ('system',104,'System',{'Channel':'SyntheticLog'},None,None,{'channel':'System','event_id':104,'severity':'Critical','tactic':'DefenseEvasion'}),
        ('rdp_auth',1149,'Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational',None,None,{'Param1':'AuditUser','Param2':'AUDIT','Param3':'192.0.2.10'},{'channel':'RDP','event_id':1149,'user':'AUDIT\\AuditUser','source_ip':'192.0.2.10','severity':'Medium'}),
        ('rdp_session',21,'Microsoft-Windows-TerminalServices-LocalSessionManager/Operational',{'User':'AUDIT\\AuditUser','Address':'LOCAL'},None,None,{'channel':'RDP','event_id':21,'source_ip':'','user':'AUDIT\\AuditUser'}),
        ('powershell_script',4104,'Microsoft-Windows-PowerShell/Operational',{'MessageNumber':'1','ScriptBlockText':'Write-Output synthetic','Path':'C:\\Audit\\script.ps1'},None,None,{'channel':'PowerShell','event_id':4104,'detail':'Write-Output synthetic','process':'C:\\Audit\\script.ps1'}),
        ('powershell_legacy',400,'Windows PowerShell',None,['EngineVersion=2.0\nHostApplication=synthetic-powershell'],None,{'channel':'PowerShell','event_id':400,'detail':'synthetic-powershell','severity':'High'}),
        ('defender',5001,'Microsoft-Windows-Windows Defender/Operational',None,None,None,{'channel':'Defender','event_id':5001,'severity':'High','tactic':'DefenseEvasion'}),
        ('task_scheduler',106,'Microsoft-Windows-TaskScheduler/Operational',{'TaskName':'\\AuditTask','UserName':'AuditUser'},None,None,{'channel':'TaskScheduler','event_id':106,'user':'AuditUser','severity':'Medium'}),
        ('wmi',5861,'Microsoft-Windows-WMI-Activity/Operational',{'ESS':'SyntheticConsumer','PossibleCause':'SyntheticCause'},None,None,{'channel':'WMI','event_id':5861,'detail':'SyntheticConsumer SyntheticCause','severity':'High'}),
        ('bits',59,'Microsoft-Windows-Bits-Client/Operational',{'url':'https://audit.example/payload','name':'SyntheticJob'},None,None,{'channel':'BITS','event_id':59,'severity':'Medium','tactic':'CommandAndControl'}),
    ]
    fixtures = [dict(name=n,query=i,eventId=e,xml=fixture(e,c,d,raw,u),expected=exp) for i,(n,e,c,d,raw,u,exp) in enumerate(cases)]
    def add(query, event_id, data, expected):
        fixtures.append(dict(name=f'query_{query}_event_{event_id}',query=query,eventId=event_id,
                             xml=fixture(event_id,cases[query][2],data),expected=dict(event_id=event_id,**expected)))
    subject={'SubjectDomainName':'AUDIT','SubjectUserName':'Operator','TargetDomainName':'AUDIT','TargetUserName':'AuditUser'}
    for event_id,severity in [(4720,'High'),(4722,'Medium'),(4724,'Medium'),(4725,'Medium'),(4726,'Medium'),(4738,'Info'),(4781,'High')]:
        add(2,event_id,dict(subject,OldTargetUserName='OldUser',NewTargetUserName='NewUser'),dict(user='AUDIT\\Operator',severity=severity,tactic='Persistence'))
    for event_id in [4728,4732,4733,4756]:
        add(2,event_id,dict(subject,MemberName='-',MemberSid='S-1-5-21-1234',TargetSid='S-1-5-32-544'),
            dict(severity='Low' if event_id==4733 else 'High',tactic='PrivilegeEscalation',detail='成员 S-1-5-21-1234 → 组 AUDIT\\AuditUser'))
    add(2,4697,dict(subject,ServiceFileName='C:\\Audit\\service.exe'),dict(user='AUDIT\\Operator',process='C:\\Audit\\service.exe',severity='Medium',tactic='Persistence'))
    for event_id in [4698,4699,4702]:
        add(2,event_id,dict(subject,TaskName='\\AuditTask',TaskContent='<Task><Actions><Exec><Command>audit.exe</Command><Arguments>--synthetic</Arguments></Exec></Actions></Task>'),
            dict(process='audit.exe --synthetic',severity='Medium' if event_id==4698 else 'Low',tactic='Persistence'))
    add(2,4648,dict(subject,TargetServerName='audit.example',IpAddress='192.0.2.10',ProcessName='audit.exe'),
        dict(user='AUDIT\\Operator',source_ip='192.0.2.10',process='audit.exe',severity='Low',tactic='LateralMovement'))
    add(2,4719,dict(subject,SubcategoryGuid='SyntheticGuid',AuditPolicyChanges='SyntheticChange'),
        dict(detail='子类别: SyntheticGuid 变更: SyntheticChange',severity='High',tactic='DefenseEvasion'))
    add(7,7045,dict(ImagePath='C:\\Temp\\service.exe',AccountName='AuditUser'),dict(process='C:\\Temp\\service.exe',user='AuditUser',severity='High',tactic='Persistence'))
    add(7,7040,dict(param1='EventLog',param2='automatic',param3='disabled'),dict(detail='服务 EventLog: automatic → disabled',severity='High',tactic='DefenseEvasion'))
    for event_id in [6005,6006,6008]:
        add(7,event_id,{},dict(severity='Low' if event_id==6008 else 'Info',tactic=None))
    for event_id in [24,25]:
        add(9,event_id,dict(Address='::ffff:192.0.2.10',User='AuditUser'),dict(source_ip='192.0.2.10',user='AuditUser',tactic='InitialAccess'))
    for event_id in [1116,1117]:
        add(12,event_id,{'Threat Name':'SyntheticThreat','Severity Name':'synthetic-high','Action Name':'synthetic-action','Path':'C:\\Audit\\sample','Detection User':'AuditUser'},
            dict(process='C:\\Audit\\sample',user='AuditUser',severity='High' if event_id==1116 else 'Medium',tactic='Execution'))
    add(12,5007,{'New Value':'Exclusions\\SyntheticPath'},dict(detail='新值: Exclusions\\SyntheticPath',severity='High',tactic='DefenseEvasion'))
    for event_id in [5010,5012]:add(12,event_id,{},dict(severity='High',tactic='DefenseEvasion'))
    for event_id in [140,141]:add(13,event_id,dict(TaskName='\\AuditTask'),dict(severity='Low',tactic='Persistence',detail='任务: \\AuditTask'))
    named_tests=len(fixtures)+8
    (work/'src/fixtures.json').write_text(json.dumps(fixtures,ensure_ascii=False),encoding='utf-8')
    tests = r'''
#[cfg(test)] mod tests {
use super::*;
fn fixture_values()->Vec<serde_json::Value> {serde_json::from_str(include_str!("fixtures.json")).unwrap()}
fn project_case(i:usize) {
    let f=&fixture_values()[i]; let (result,calls)=collect::eventlog::project(f["query"].as_u64().unwrap() as usize,vec![f["xml"].as_str().unwrap().into()],None,1);
    assert_eq!(calls.len(),16);assert!(result.errors.is_empty());assert_eq!(result.events.len(),1,"{}",f["name"]);
    let row=serde_json::to_value(&result.events[0]).unwrap();
    for (key,value) in f["expected"].as_object().unwrap() {assert_eq!(&row[key],value,"{}: {}",f["name"],key);}
    let time=result.events[0].time.unwrap();assert_eq!(time.timestamp(),1767323045);assert_eq!(time.timestamp_subsec_nanos(),123456700);
}
__CASE_TESTS__
#[test] fn query_contract_and_widened_day_arithmetic() {
    let (_,calls)=collect::eventlog::project(usize::MAX,vec![],None,u32::MAX);
    let maxima=[4000,5000,3000,20000,2000,500,500,2000,1000,1000,500,3000,1000,1000,200,1000];
    assert_eq!(calls.len(),16);
    for (i,c) in calls.iter().enumerate() {assert_eq!(c["max"],maxima[i]);assert!(c["xpath"].as_str().unwrap().contains("371085174288000000"));}
}
#[test] fn each_query_error_propagates_once_in_order() {
    for i in 0..16 {let (result,calls)=collect::eventlog::project(i,vec![],Some("synthetic denied".into()),1);
        assert!(result.events.is_empty());assert_eq!(result.errors,vec![format!("{}: synthetic denied",calls[i]["channel"].as_str().unwrap())]);}
}
#[test] fn nonexistent_channel_errors_are_discarded_by_text() {
    for i in 0..16 {for error in ["15007","not found","找不到"] {
        let (result,_)=collect::eventlog::project(i,vec![],Some(error.into()),1);assert!(result.errors.is_empty());}}
}
#[test] fn noise_and_network_local_logons_filtered() {
    let xml=fixture_values()[0]["xml"].as_str().unwrap().to_string();
    for x in [xml.replace("AuditUser","SYSTEM"),xml.replace("AuditUser","SYNTHETIC$"),xml.replace(">10<",">3<").replace("::ffff:192.0.2.10","127.0.0.1")] {
        let (r,_)=collect::eventlog::project(0,vec![x],None,1);assert!(r.events.is_empty());}
}
#[test] fn powershell_parts_deduplicate_and_truncate_by_characters() {
    let xml=fixture_values()[10]["xml"].as_str().unwrap().to_string();
    let long=xml.replace("Write-Output synthetic",&"证".repeat(800));
    let second=long.replace(">1<",">2<");
    let (r,_)=collect::eventlog::project(10,vec![long.clone(),long,second],None,1);
    assert_eq!(r.events.len(),1);assert_eq!(r.events[0].detail.chars().count(),600);
}
#[test] fn bits_substring_allowlist_can_hide_unrelated_hostname() {
    let x=fixture_values()[15]["xml"].as_str().unwrap().replace("audit.example","microsoft.com.audit.example");
    let (r,_)=collect::eventlog::project(15,vec![x],None,1);assert!(r.events.is_empty());
}
#[test] fn irrelevant_xml_root_is_accepted_as_default_event() {
    let (r,_)=collect::eventlog::project(7,vec!["<Unrelated/>".into()],None,1);
    assert_eq!(r.events.len(),1);assert_eq!(r.events[0].event_id,0);assert!(r.events[0].time.is_none());
}
#[test] fn malformed_xml_is_dropped_and_invalid_time_is_absent() {
    let invalid=fixture_values()[7]["xml"].as_str().unwrap().replace("2026-01-02T03:04:05.1234567Z","invalid-time");
    let (r,_)=collect::eventlog::project(7,vec!["<Event>".into(),invalid],None,1);
    assert_eq!(r.events.len(),1);assert!(r.events[0].time.is_none());assert!(r.errors.is_empty());
}
}
'''
    tests = tests.replace('__CASE_TESTS__','\n'.join(f'#[test] fn {f["name"]}() {{project_case({i});}}' for i,f in enumerate(fixtures)))
    main = '#![allow(dead_code)]\nmod model;\nmod analysis;\nmod collect {pub mod util {include!("util.rs");} pub mod eventlog {include!("eventlog.rs");}}\nfn main() {let (_,calls)=collect::eventlog::project(usize::MAX,vec![],None,1);println!("{}",serde_json::to_string(&calls).unwrap());}\n'+tests
    (work/'src/main.rs').write_text(main,encoding='utf-8')
    # A private, dependency-only build; fixed native target/lock are never touched.
    command = ['cargo','test','--offline','--manifest-path',str(work/'Cargo.toml'),'--','--test-threads=1']
    result = subprocess.run(command,capture_output=True,text=True,encoding='utf-8',errors='replace')
    (work/'tests.log').write_text(result.stdout+result.stderr,encoding='utf-8')
    if result.returncode or f'{named_tests} passed; 0 failed' not in result.stdout:
        print(result.stdout+result.stderr)
        raise RuntimeError('Projection reproduction failed; private log: '+str(work/'tests.log'))
    result = subprocess.run(['cargo','run','--offline','--quiet','--manifest-path',str(work/'Cargo.toml')],check=True,capture_output=True,text=True,encoding='utf-8')
    calls = json.loads(result.stdout)
    callsites=list(re.finditer(r'\brun\(\s*"([^"]+)"',extracted['collect']))
    assert len(callsites)==len(calls)
    collect_offset=event.index('pub fn collect(')
    for i,call in enumerate(calls):
        call['id']='WI-EVENT-QUERY-'+str(i+1).zfill(2)
        call['eventIds']=[int(v) for v in re.findall(r'EventID=(\d+)',call['xpath'])]
        call['outputChannel']=cases[i][-1].get('channel',cases[i][2])
        assert callsites[i][1]==call['channel']
        call['sourceLine']=event.count('\n',0,collect_offset+callsites[i].start())+1
        selected=[f for f in fixtures if f['query']==i]
        assert set(f['eventId'] for f in selected)==set(call['eventIds']), 'Not all query event IDs have a positive fixture'
        call['fixtureInputFields']=sorted(set(k for f in selected for k in re.findall(r'<Data Name="([^"]+)"',f['xml'])))
        call['positiveEventIdFixtures']=[f['name'] for f in selected]
        call['projectionFixture']=cases[i][0]
        call['state']='synthetic-projection-verified; actual-query-not-accepted'
    # Read the already captured report once, read-only; no host or report content goes public.
    meta=json.loads((ROOT/'artifacts/collection-0.9.2-live-desktop.json').read_text())
    private=ROOT/'.work'/meta['privateRunId']
    dbpath=private/'workspace/workspace.sqlite'
    with sqlite3.connect(dbpath.as_uri()+'?mode=ro',uri=True) as db:
        report=json.loads(db.execute('SELECT raw FROM acquisitions').fetchone()[0])
    attribution=[]
    errors=[e.removeprefix('日志: ') for e in report['errors'] if e.startswith('日志: ')]
    for ordinal,error in enumerate(errors):
        channel=error.split(':',1)[0]
        channel_errors=[e for e in errors if e.split(':',1)[0]==channel]
        candidates=[c['id'] for c in calls if c['channel']==channel]
        # At most one propagated error per query; stable call order, final retain preserves order.
        prior=sum(e.split(':',1)[0]==channel for e in errors[:ordinal])
        possible=candidates[prior:len(candidates)-(len(channel_errors)-prior-1)]
        assert possible, 'Unresolved or changed report error source'
        attribution.append(dict(errorOrdinal=ordinal,channel=channel,sourceQueryIds=possible,
                                sourceConstrainedInference=True,directCallsiteTelemetry=False))
    (work/'saved-report-links.json').write_text(json.dumps(dict(attribution=attribution,originalErrors=report['errors']),ensure_ascii=False,indent=2),encoding='utf-8')
    for p,expected in source_hashes.items():assert sha(WI/p)==expected,p
    artifact=dict(date='2026-10-30',kind='synthetic-real-parser-and-projection-audit',passed=True,
                  sourceSha256=source_hashes,extractedFunctionSha256={n:hashlib.sha256(body.encode()).hexdigest() for n,body in extracted.items()},
                  isolatedNamedTestsPassed=named_tests,querySites=len(calls),positiveEventIdFixtures=len(fixtures),calls=calls,
                  harnessCargoLockSha256=sha(work/'Cargo.lock'),
                  savedReportErrors=len(report['errors']),eventQueryErrors=len(errors),
                  sourceConstrainedUniqueErrorAttributions=sum(len(a['sourceQueryIds'])==1 for a in attribution),
                  directCallsiteTelemetryAvailable=False,actualXmlParserUsed=True,originalModelUsed=True,
                  windowsEventApiInvoked=False,newCollectionExecuted=False,productionSourcesChanged=False,
                  allSubitemsAccepted=False,p0P1OverallAccepted=False,
                  newlyReproducedLimitations=['Missing-channel query errors are discarded by substring, independently of EVTX export warnings.',
                    'BITS allowlist substring can exclude unrelated hostnames or URLs containing allowed domain text.',
                    'Well-formed XML with an irrelevant root becomes a default RawEvent; malformed XML is silently skipped.',
                    'Invalid source time becomes None without a parser error; no source time is fabricated.'],
                  limitations=['Synthetic XML and query responses prove projection behavior only, not real Windows channel acquisition.',
                    'Each query event ID has one positive fixture; all payload variants and filter branches are not individually tested.',
                    'Saved-report callsite links follow source order constraints; they are not original runtime telemetry.',
                    'All temporary native builds stay private and do not replace the fixed production binary.'])
    destination=ROOT/'artifacts/wi-event-projection-20261030.json'
    destination.write_text(json.dumps(artifact,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:v for k,v in artifact.items() if k not in ['calls','extractedFunctionSha256','sourceSha256']},ensure_ascii=False))


if __name__=='__main__':main()

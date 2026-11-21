"""Execute the unchanged WI query body against isolated synthetic API responses.

No Windows event API, source collection, production binary rebuild or source patch.
This is branch reproduction, not Windows/API/parser acceptance.
"""
from pathlib import Path
import argparse
from datetime import date
import hashlib
import json
import subprocess
import uuid

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'third-party/LovelyWinInspect/src/collect/eventlog.rs'

HARNESS = r'''
#![allow(non_snake_case, non_upper_case_globals, non_camel_case_types, dead_code)]
use std::cell::RefCell;
use std::ffi::c_void;
#[derive(Clone,Copy)] struct EVT_HANDLE(isize);
impl EVT_HANDLE { fn is_invalid(&self)->bool { self.0==0 } }
struct EvtHandle(EVT_HANDLE);
impl Drop for EvtHandle { fn drop(&mut self) { STATE.with(|s|s.borrow_mut().closed.push(self.0.0)); } }
struct PCWSTR(*const u16);
struct Flag(u32);
const EvtQueryChannelPath:Flag=Flag(1);
const EvtQueryReverseDirection:Flag=Flag(2);
const EvtRenderEventXml:Flag=Flag(1);
#[derive(Debug)] struct Error;
impl Error { fn message(&self)->&str { "synthetic failure" } }
#[derive(Debug)] pub struct RawEvent;
#[derive(Default)] struct State { mode:u8, next:usize, render:usize, closed:Vec<isize> }
thread_local! { static STATE:RefCell<State>=RefCell::new(State::default()); }
fn wide(s:&str)->Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }
// Parser is a seam, deliberately not a reproduction of roxmltree semantics.
fn parse_xml(s:&str)->Option<RawEvent> { if s=="valid" {Some(RawEvent)} else {None} }
unsafe fn EvtQuery(_:Option<EVT_HANDLE>,_:PCWSTR,_:PCWSTR,_:u32)->Result<EVT_HANDLE,Error> {
    STATE.with(|s|if s.borrow().mode==1 {Err(Error)} else {Ok(EVT_HANDLE(1))})
}
unsafe fn EvtNext(_:EVT_HANDLE, handles:&mut [isize],_:u32,_:u32,returned:&mut u32)->Result<(),Error> {
    STATE.with(|s| { let mut s=s.borrow_mut(); s.next+=1;
        if s.mode==2 || s.next>1 { *returned=0; return Err(Error); }
        if s.mode==0 { *returned=0; return Ok(()); }
        handles[0]=10; handles[1]=11; *returned=2; Ok(())
    })
}
unsafe fn EvtRender(_:Option<EVT_HANDLE>,_:EVT_HANDLE,_:u32,bytes:u32,ptr:Option<*mut c_void>,used:&mut u32,props:&mut u32)->Result<(),Error> {
    STATE.with(|s| { let mut s=s.borrow_mut(); s.render+=1; *props=0;
        if s.mode==4 { *used=0; return Err(Error); }
        if (s.mode==6 || s.mode==7) && bytes==16384 { *used=20000; return Err(Error); }
        if s.mode==7 { *used=0; return Err(Error); }
        let data:Vec<u16>=if s.mode==5 {"invalid"} else {"valid"}.encode_utf16().chain(Some(0)).collect();
        *used=(data.len()*2) as u32;
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(),ptr.unwrap() as *mut u16,data.len()); }
        Ok(())
    })
}
__QUERY__
fn run(mode:u8,max:usize)->Result<Vec<RawEvent>,String> {
    STATE.with(|s|*s.borrow_mut()=State{mode,..Default::default()}); query("Synthetic","*",max)
}
fn closed(expected:&[isize]) {
    STATE.with(|s| {let mut actual=s.borrow().closed.clone();actual.sort();assert_eq!(actual,expected);});
}
#[test] fn query_open_error_is_propagated() { assert!(run(1,5).unwrap_err().contains("synthetic failure")); closed(&[]); }
#[test] fn clean_empty_and_next_failure_are_indistinguishable() { assert_eq!(run(0,5).unwrap().len(),0);closed(&[1]);assert_eq!(run(2,5).unwrap().len(),0);closed(&[1]); }
#[test] fn next_failure_after_records_returns_partial_ok() { assert_eq!(run(3,5).unwrap().len(),2); STATE.with(|s|assert_eq!(s.borrow().next,2));closed(&[1,10,11]); }
#[test] fn render_failure_is_silently_skipped() { assert_eq!(run(4,5).unwrap().len(),0);closed(&[1,10,11]); }
#[test] fn parser_none_is_silently_skipped() { assert_eq!(run(5,5).unwrap().len(),0);closed(&[1,10,11]); }
#[test] fn render_resize_retries_and_keeps_records() { assert_eq!(run(6,5).unwrap().len(),2);STATE.with(|s|assert_eq!(s.borrow().render,3));closed(&[1,10,11]); }
#[test] fn render_retry_failure_is_silently_skipped() { assert_eq!(run(7,5).unwrap().len(),0);closed(&[1,10,11]); }
#[test] fn cap_reached_has_no_truncation_marker() { assert_eq!(run(3,1).unwrap().len(),1); STATE.with(|s|assert_eq!(s.borrow().next,1));closed(&[1,10,11]); }
'''


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--receipt', type=Path, default=ROOT / 'artifacts/wi-query-branches-20261030.json')
    args = parser.parse_args()
    before = sha(SOURCE)
    text = SOURCE.read_text(encoding='utf-8')
    start = text.index('pub fn query(')
    end = text.index('\nfn parse_xml(', start)
    query = text[start:end].rstrip()
    run_id = str(uuid.uuid4())
    work = ROOT / '.work' / ('wi-query-branches-' + run_id)
    work.mkdir(parents=True, exist_ok=False)
    harness = work / 'query-branches.rs'
    harness.write_text(HARNESS.replace('__QUERY__', query), encoding='utf-8')
    executable = work / 'query-branches.exe'
    compiler = subprocess.run(['rustc', '--version'], check=True, capture_output=True, text=True).stdout.strip()
    subprocess.run(['rustc', '--edition=2024', '--test', str(harness), '-o', str(executable)], check=True)
    result = subprocess.run([str(executable), '--test-threads=1'], capture_output=True, text=True)
    (work / 'result.log').write_text(result.stdout + result.stderr, encoding='utf-8')
    if result.returncode or '8 passed; 0 failed' not in result.stdout:
        raise RuntimeError('Branch reproduction failed; see private work log')
    assert sha(SOURCE) == before, 'Source changed during audit'
    report = dict(
        auditId=run_id, date=date.today().isoformat(), kind='isolated-source-branch-reproduction',
        source=SOURCE.relative_to(ROOT).as_posix(), sourceSha256=before,
        queryBodySha256=hashlib.sha256(query.encode()).hexdigest(),
        queryStartLine=text.count('\n', 0, start)+1,
        queryEndLine=text.count('\n', 0, end), compiler=compiler,
        syntheticTestsPassed=8, passed=True, productionSourceChanged=False,
        windowsEventApiInvoked=False, newCollectionExecuted=False, productionBinaryRebuilt=False,
        actualXmlParserTested=False, nativeHandleLifecycleAccepted=False,
        observations=[
            'EvtQuery failure returns Err with channel and message.',
            'Clean empty and EvtNext failure both return Ok(empty).',
            'EvtNext failure after a batch returns Ok(partial records).',
            'EvtRender and retry failures drop events without an error.',
            'A parser None response drops an event without an error.',
            'The max cap returns Ok(records) without a truncation marker.',
            'Query code releases all mock handles, including records skipped by the cap.',
        ],
        unresolved=['Current stored reports do not reveal whether these silent branches occurred.',
                    'API, parser and handle objects are synthetic seams; no live Windows behavior is accepted.',
                    'Fixed production native binaries remain unchanged; these failure semantics are not repaired.'],
        allSubitemsAccepted=False, p0P1OverallAccepted=False,
    )
    args.receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()

"""Extract candidate query unchanged; synthetic API seams, never host collection."""
import argparse,importlib.util,json,subprocess,hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--work-receipt',type=Path,default=root/'artifacts/wi-candidate-work.json')
parser.add_argument('--receipt',type=Path,default=root/'artifacts/wi-candidate-branches.json')
args=parser.parse_args()
spec=importlib.util.spec_from_file_location('old',root/'scripts/audit-wi-query-branches.py');old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
meta=json.loads(args.work_receipt.read_text());work=Path(meta['root'])
source=(Path(meta['source'])/'src/collect/eventlog.rs').read_text(encoding='utf-8')
start=source.index('#[derive(Debug)]\npub struct QueryOutcome');end=source.index('\nfn parse_xml(',start)
query=source[start:end]
fixed=old.SOURCE.read_text(encoding='utf-8')
bits=fixed.index('// ---- BITS 下载')
predicate=fixed[fixed.index('let lower = ',bits):fixed.index('if benign',bits)]
h=old.HARNESS[:old.HARNESS.index('fn run(mode:')]
h=h.replace('struct Error;', 'struct Error(i32); struct Code(i32);').replace('impl Error {', 'impl Error { fn code(&self)->Code {Code(self.0)}').replace('Err(Error)', 'Err(Error(5))').replace('if s.mode==0 { *returned=0; return Ok(()); }','if s.mode==0 { *returned=0; return Err(Error(259)); }')
model='mod model { #[derive(Debug,Default)] pub struct EventQueryDiagnostic {pub channel:String,pub xpath:String,pub limit:usize,pub returned_count:usize,pub normal_end:bool,pub limit_reached:bool,pub issues:Vec<String>} }'
h=h.replace('__QUERY__', model+'\n'+query)
h+=r"""
fn run(mode:u8,max:usize)->QueryOutcome { STATE.with(|s|*s.borrow_mut()=State{mode,..Default::default()}); query("Synthetic","*",max) }
fn closed(expected:&[isize]) { STATE.with(|s| {let mut actual=s.borrow().closed.clone();actual.sort();assert_eq!(actual,expected);}); }
#[test] fn open_failure(){let r=run(1,5);assert!(r.events.is_empty());assert!(r.diagnostic.issues[0].contains("query:"));closed(&[]);}
#[test] fn clean_end(){let r=run(0,5);assert!(r.events.is_empty());assert!(r.diagnostic.normal_end);assert!(r.diagnostic.issues.is_empty());closed(&[1]);}
#[test] fn first_next_failure(){let r=run(2,5);assert!(!r.diagnostic.normal_end);assert!(r.diagnostic.issues[0].contains("next:"));closed(&[1]);}
#[test] fn partial_preserved(){let r=run(3,5);assert_eq!(r.events.len(),2);assert_eq!(r.diagnostic.returned_count,2);assert!(!r.diagnostic.normal_end);assert!(r.diagnostic.issues[0].contains("next:"));closed(&[1,10,11]);}
#[test] fn render_failure(){let r=run(4,5);assert!(r.diagnostic.issues.iter().any(|e|e.contains("render:")));closed(&[1,10,11]);}
#[test] fn parse_failure(){let r=run(5,5);assert!(r.diagnostic.issues.iter().any(|e|e.contains("parse:")));closed(&[1,10,11]);}
#[test] fn retry_success(){let r=run(6,5);assert_eq!(r.events.len(),2);STATE.with(|s|assert_eq!(s.borrow().render,3));closed(&[1,10,11]);}
#[test] fn retry_failure(){let r=run(7,5);assert!(r.events.is_empty());assert!(r.diagnostic.issues.iter().any(|e|e.contains("render:")));closed(&[1,10,11]);}
#[test] fn limit_unknown(){let r=run(3,1);assert_eq!(r.events.len(),1);assert!(r.diagnostic.limit_reached);assert!(!r.diagnostic.normal_end);closed(&[1,10,11]);}
"""
h+='\nfn fixed_bits(url: &str) -> bool {\n'+predicate+'\nbenign\n}\n'
h+=r'''
#[test] fn bits_differential() {
    let allowed = "https://sub.microsoft.com/a";
    let unrelated = "https://unrelated.test/documentation/microsoft.com";
    assert!(fixed_bits(allowed));
    assert!(allowed_bits_host(allowed));
    assert!(fixed_bits(unrelated));
    assert!(!allowed_bits_host(unrelated));
    assert!(!allowed_bits_host("invalid URL"));
}
'''
path=work/'candidate-branches.rs';path.write_text(h,encoding='utf-8');exe=work/'candidate-branches.exe'
subprocess.run(['rustc','--edition=2024','--test',str(path),'-o',str(exe)],check=True)
r=subprocess.run([str(exe),'--test-threads=1'],capture_output=True,text=True);(work/'branches.log').write_text(r.stdout+r.stderr);print(r.stdout);assert r.returncode==0 and '11 passed; 0 failed' in r.stdout
args.receipt.write_text(json.dumps(dict(passed=True,syntheticOnly=True,windowsApiInvoked=False,newCollectionExecuted=False,querySha256=hashlib.sha256(query.encode()).hexdigest(),tests=11,bitsDifferential=True),indent=2))

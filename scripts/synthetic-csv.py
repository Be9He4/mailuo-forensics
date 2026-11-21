"""New synthetic sources only; independent stdlib csv oracle for compatible cases."""
import csv, io, json, hashlib, sys
from pathlib import Path
root = Path(sys.argv[1]); root.mkdir(parents=True, exist_ok=False)
(root/'nested').mkdir()
cases = {}
def fixture(name, text, delim=',', sniff=None):
    data = text.encode('utf-8'); (root/name).write_bytes(data)
    rows = list(csv.reader(io.StringIO(text.removeprefix('\ufeff'), newline=''), delimiter=delim))
    # stdlib emits [] for blank lines; native preserves a single empty cell.
    rows = [r if r else [''] for r in rows]
    cases[name] = dict(rows=rows, delimiter=delim, autoDelimiter=sniff or delim)
main = '\ufeffid,note,value\r\n'
main += '18446744073709551615,"a,b",00123\r\n'
main += '2,"line\r\nbreak","she said ""hi"""\r\n'
main += '3,<img src=x onerror=alert(1)>,=1+1\r\n'
main += '4,,\r\n\r\nshort\r\n'
main += ''.join(f'{i}, csv value {i} ,{i:06d}\r\n' for i in range(7,125))
fixture('main.csv',main)
fixture('tabs.tsv','name\tvalue\r甲\t乙\r"tab\tinside"\tlast\r', '\t')
fixture('semi.csv','"a,a,a";b\n"c,c,c";d\n',';')
fixture('pipe.csv','a|b\nx|y\n','|')
fixture('colon.csv','a:b\nx:y\n',':',',')
fixture('unicode.csv','甲😀乙\n1😀2\n','😀',',')
fixture('empty.csv','')
(root/'invalid.csv').write_bytes(b'a,b\n1,\xff\n')
(root/'unterminated.csv').write_bytes(b'a,b\n"open,value')
(root/'empty-quoted.csv').write_bytes(b'""')
(root/'many.csv').write_text(''.join(f'{i},v{i}\n' for i in range(50003)),encoding='utf-8',newline='')
prefix = ''.join(f'{i},v{i}\n' for i in range(50003)).encode()
(root/'capped.csv').write_bytes(prefix + b'"' + b'X'*(16*1024*1024) + b'"\n')
fixture('wide.csv',','.join(f'c{i}' for i in range(120))+'\n1,\n')
files = {p.name:dict(sha256=hashlib.sha256(p.read_bytes()).hexdigest(),bytes=str(p.stat().st_size),mtimeNs=str(p.stat().st_mtime_ns)) for p in root.iterdir() if p.is_file()}
(root.parent/'csv-oracles.json').write_text(json.dumps(dict(cases=cases,files=files),ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(dict(passed=True,files=len(files),mainRows=len(cases['main.csv']['rows']))))

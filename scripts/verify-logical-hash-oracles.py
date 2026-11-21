"""Independent libvhdi full decoded streams for the existing owned nine-case matrix."""
from pathlib import Path
import sys,json,hashlib
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.tools/bitlocker-oracle'))
import pyvhdi
rows=[]
for algorithm in ['cbc128','xts128','xts256']:
    folder=ROOT/'.work/bitlocker-0.6.3-matrix'/algorithm
    raw=folder/'encrypted.img'
    expected=hashlib.sha256(raw.read_bytes()).hexdigest()
    for container in ['raw','fixed','dynamic']:
        path=raw if container=='raw' else folder/('encrypted.vhdx' if container=='fixed' else 'dynamic.vhdx')
        if container=='raw':logical_size=path.stat().st_size;digest=expected
        else:
            reader=pyvhdi.file();reader.open(str(path));logical_size=reader.get_media_size();hasher=hashlib.sha256();count=0
            while count<logical_size:
                data=reader.read_buffer(min(4*1024**2,logical_size-count));assert data
                hasher.update(data);count+=len(data)
            reader.close();digest=hasher.hexdigest()
        assert logical_size==raw.stat().st_size and digest==expected
        rows.append(dict(algorithm=algorithm,container=container,path=str(path),logicalBytes=str(logical_size),logicalSha256=digest,physicalBytes=str(path.stat().st_size),physicalSha256=hashlib.sha256(path.read_bytes()).hexdigest()))
version=json.loads((ROOT/'package.json').read_text(encoding='utf-8'))['version']
output=ROOT/f'artifacts/logical-hash-{version}-oracles.json'
output.write_text(json.dumps(dict(passed=True,reference='libvhdi full decoded stream vs independently hashed RAW bytes',rows=rows),indent=2),encoding='utf-8')
print(json.dumps(dict(passed=True,cases=len(rows),output=str(output))))

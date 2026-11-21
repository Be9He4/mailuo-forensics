"""New owned BCP directories + independent XML/encoding/content oracles."""
from pathlib import Path
import sys,json,hashlib,xml.etree.ElementTree as ET
root=Path(sys.argv[1]).resolve();root.mkdir(parents=True,exist_ok=False)
def index(folder,datasets):
 message=ET.Element('MESSAGE');outer=ET.SubElement(message,'DATASET',name='WA_COMMON_010013')
 for code,encoding,files in datasets:
  row=ET.SubElement(outer,'DATA');ET.SubElement(row,'ITEM',key='A010004',val=code);ET.SubElement(row,'ITEM',key='I010039',val=encoding)
  fset=ET.SubElement(row,'DATASET',name='WA_COMMON_010014')
  for name,count in files:
   file=ET.SubElement(fset,'DATA');ET.SubElement(file,'ITEM',key='H010020',val=name);ET.SubElement(file,'ITEM',key='I010034',val=str(count))
  fields=ET.SubElement(row,'DATASET',name='WA_COMMON_010015');field=ET.SubElement(fields,'DATA');ET.SubElement(field,'ITEM',key='A',eng='NAME',chn='名称');ET.SubElement(field,'ITEM',key='B',eng='VALUE',chn='值')
 ET.ElementTree(message).write(folder/'GAB_ZIP_INDEX.xml',encoding='utf-8',xml_declaration=True)
def folder(name):p=root/name;p.mkdir();return p
main=folder('indexed');expected=[]
for n in range(205):
 values=[f'行{n+1}',str(18446744073709551615 if n==0 else n)]
 if n==6:values=['<img src=x onerror=alert(1)>','escaped & literal']
 if n==7:values=['','']
 if n==8:values=['']
 if n==12:values=['extra','value','third-column']
 expected.append(values)
for name,values in [('one.bcp',expected[:60]),('two.bcp',expected[60:])]:
 data='\r\n'.join('\t'.join(v) for v in values)+'\r\n';(main/name).write_bytes(data.encode('utf-8'))
gbk=[[f'中文{i}',str(i)] for i in range(105)];(main/'中文.bcp').write_bytes(('\n'.join('\t'.join(v) for v in gbk)+'\n').encode('gbk'))
(main/'unknown.bcp').write_bytes(b'unknown\t1\n');(main/'long.bcp').write_bytes(b'X'*(8*1024**2+1)+b'\n');(main/'replacement.bcp').write_bytes(b'bad\xff\tvalue\n')
index(main,[('WA_MAIN','UTF-8',[('one.bcp',9007199254740993),('two.bcp',145)]),('WA_GBK','GBK',[('中文.bcp',105)]),('WA_UNKNOWN','NOT-AN-ENCODING',[('unknown.bcp',1)]),('WA_MISSING','UTF-8',[('missing.bcp',3)]),('WA_LONG','UTF-8',[('long.bcp',1)]),('WA_REPLACEMENT','UTF-8',[('replacement.bcp',1)])])
fallback=folder('fallback');(fallback/'one-WA_FALLBACK-a.bcp').write_text('a\t1\nb\t2\n',encoding='utf-8');(fallback/'two-WA_FALLBACK-b.bcp').write_text('c\t3\n',encoding='utf-8')
unsafe=folder('unsafe');index(unsafe,[('WA_UNSAFE','UTF-8',[('../outside.bcp',1)])]);(root/'outside.bcp').write_text('OUTSIDE\tMUST_NOT_READ\n',encoding='utf-8')
mutable=folder('mutable');(mutable/'data.bcp').write_text('ORIGINAL_MUTABLE\t1\n',encoding='utf-8');index(mutable,[('WA_MUTABLE','UTF-8',[('data.bcp',1)])])
empty=folder('empty');bad=folder('bad-index');(bad/'GAB_ZIP_INDEX.xml').write_text('<MESSAGE><BROKEN></MESSAGE>',encoding='utf-8')
duplicates=folder('duplicate');(duplicates/'data.bcp').write_text('duplicate\t1\n',encoding='utf-8');index(duplicates,[('WA_DUP','UTF-8',[('data.bcp',1)]),('WA_DUP','UTF-8',[('data.bcp',1)])])
# Independently parse all scalar declarations and decode known payloads.
xml=ET.parse(main/'GAB_ZIP_INDEX.xml');assert xml.find('.//ITEM[@key="I010034"]').attrib['val']=='9007199254740993'
actual=[]
for name in ['one.bcp','two.bcp']:
 for line in (main/name).read_bytes().splitlines():actual.append(line.decode('utf-8').split('\t'))
assert actual==expected;assert [line.decode('gbk').split('\t') for line in (main/'中文.bcp').read_bytes().splitlines()]==gbk
files={p.relative_to(root).as_posix():{'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':str(p.stat().st_size),'mtimeNs':str(p.stat().st_mtime_ns)} for p in root.rglob('*') if p.is_file()}
(root.parent/'bcp-oracles.json').write_text(json.dumps(dict(expected=expected,gbk=gbk,files=files,declaredMain=str(9007199254740993+145)),ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps({'passed':True,'actualMainRows':205,'gbkRows':105,'files':len(files)}))

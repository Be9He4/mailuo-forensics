"""Only a new synthetic directory, no host evidence. Known fixtures and independent oracles."""
from pathlib import Path
import sys,json,hashlib,zipfile,io,subprocess,struct,zlib,shutil,os,ctypes
import cv2,numpy as np,pyzipper
root=Path(sys.argv[1]).resolve();assert (root/'known.mp4').is_file()
# MediaRecorder writes a streaming WebM without Duration. Finalize this owned fixture
# with a standard Info/Duration element; original media frame payloads stay intact.
def vint(data,start):
 width=1
 while not data[start]&(1<<(8-width)):width+=1
 value=data[start]&((1<<(8-width))-1)
 for byte in data[start+1:start+width]:value=(value<<8)|byte
 return value,width
def size_bytes(value,width):
 assert value<(1<<(7*width))-1
 return (value|(1<<(7*width))).to_bytes(width,'big')
recording=json.loads((root.parent/'large-recording.json').read_text(encoding='utf-8'))
for name,duration_ms in [('known.webm',3200.0),('large.webm',recording['durationMs'])]:
 data=(root/name).read_bytes()
 segment=data.index(bytes.fromhex('18538067'));seg_size,seg_width=vint(data,segment+4)
 info=data.index(bytes.fromhex('1549a966'));info_size,info_width=vint(data,info+4);start=info+4+info_width;body=data[start:start+info_size]
 assert bytes.fromhex('4489') not in body and bytes.fromhex('1c53bb6b') not in data[:4096]
 duration=bytes.fromhex('448988')+struct.pack('>d',duration_ms)
 replacement=bytes.fromhex('1549a966')+size_bytes(info_size+len(duration),info_width)+body+duration
 data=data[:info]+replacement+data[start+info_size:]
 if seg_size!=(1<<(7*seg_width))-1:data=data[:segment+4]+size_bytes(seg_size+len(duration),seg_width)+data[segment+4+seg_width:]
 (root/name).write_bytes(data)
# OpenCV's FFmpeg decoder is independent of Electron's media reader.
shutil.copyfile(root/'known.mp4',root/'large.mp4')
with (root/'large.mp4').open('ab') as f:
 f.write(struct.pack('>I',96*1024**2+8)+b'free')
 for _ in range(96):f.write(b'\x00'*1024**2)
videos=[]
for name in ['known.mp4','known.webm','large.mp4','large.webm']:
 cap=cv2.VideoCapture(str(root/name));assert cap.isOpened(),name
 frames=[];width,height=(640,360) if name=='large.webm' else (160,90)
 while True:
  ok,frame=cap.read()
  if not ok:break
  assert frame.shape[:2]==(height,width);frames.append([int(v) for v in frame[45,80,::-1]])
 cap.release();assert len(frames)>20,(name,len(frames))
 for color in [0,1,2]:assert any(p[color]>170 and all(p[j]<90 for j in range(3) if j!=color) for p in frames), (name,color)
 videos.append(dict(name=name,decodedFrames=len(frames),dimensions=[width,height],knownRedGreenBlue=True))
# A real AVI/MJPEG file; the browser is allowed to reject it explicitly.
out=cv2.VideoWriter(str(root/'unsupported.avi'),cv2.VideoWriter_fourcc(*'MJPG'),15,(160,90));assert out.isOpened()
for n in range(45):
 frame=np.zeros((90,160,3),dtype=np.uint8);frame[:,:,2]=224;out.write(frame)
out.release()
avi=cv2.VideoCapture(str(root/'unsupported.avi'));ok,frame=avi.read();assert ok and frame.shape[:2]==(90,160) and frame[45,80,2]>170;avi.release()
(root/'broken.mp4').write_bytes(b'SYNTHETIC_INVALID_MP4')
password=b'SYNTHETIC-ONLY-091';payload=b'ARCHIVE_SECRET_ORACLE\n'
with pyzipper.AESZipFile(root/'aes.zip','w',compression=zipfile.ZIP_DEFLATED,encryption=pyzipper.WZ_AES) as z:z.setpassword(password);z.writestr('secret.txt',payload)
stage=root.parent/'zip-stage';stage.mkdir();(stage/'secret.txt').write_bytes(payload)
seven_zip=os.environ.get('MAILUO_7ZIP', r'C:\Program Files\7-Zip\7z.exe' if os.name=='nt' else '7z')
subprocess.run([seven_zip,'a','-tzip','-mem=ZipCrypto','-p'+password.decode(),str(root/'zipcrypto.zip'),'secret.txt'],cwd=stage,check=True,stdout=subprocess.DEVNULL)
for name in ['aes.zip','zipcrypto.zip']:
 actual=subprocess.check_output([seven_zip,'x','-so','-p'+password.decode(),str(root/name),'secret.txt']);assert actual==payload,name
inner=io.BytesIO()
with zipfile.ZipFile(inner,'w',compression=zipfile.ZIP_DEFLATED) as z:z.writestr('nested.txt','NESTED_ARCHIVE_ORACLE\n')
with zipfile.ZipFile(root/'nested.zip','w',compression=zipfile.ZIP_DEFLATED) as z:z.writestr('inner.zip',inner.getvalue())
with zipfile.ZipFile(root/'oversized-entry.zip','w',compression=zipfile.ZIP_DEFLATED) as z:
 with z.open('too-large.txt','w') as entry:
  for _ in range(65):entry.write(b'X'*1024**2)
def pdf(path,padding=0):
 text=b'BT /F1 18 Tf 72 700 Td (LARGE_PDF_ORACLE) Tj ET'
 objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length '+str(len(text)).encode()+b' >>\nstream\n'+text+b'\nendstream']
 with path.open('wb') as f:
  f.write(b'%PDF-1.4\n');block=b'%'+b'P'*(1024**2-2)+b'\n'
  for _ in range(padding):f.write(block)
  offsets=[]
  for i,obj in enumerate(objects,1):offsets.append(f.tell());f.write(str(i).encode()+b' 0 obj\n'+obj+b'\nendobj\n')
  xref=f.tell();f.write(b'xref\n0 6\n0000000000 65535 f \n')
  for offset in offsets:f.write(f'{offset:010d} 00000 n \n'.encode())
  f.write(f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode())
pdf(root/'large.pdf',96)
# Sparse size boundaries are rejected before native copying; no 4GiB content scan.
for name,size in [('too-large.txt',64*1024**2+1),('too-large.mp4',4*1024**3+1)]:
 with (root/name).open('wb') as f:
  if os.name=='nt':
   import msvcrt
   from ctypes import wintypes
   returned=wintypes.DWORD()
   if not ctypes.windll.kernel32.DeviceIoControl(wintypes.HANDLE(msvcrt.get_osfhandle(f.fileno())),0x900c4,None,0,None,0,ctypes.byref(returned),None):raise ctypes.WinError()
  f.truncate(size)
records={}
for p in root.iterdir():
 if not p.is_file():continue
 stat=p.stat();record=dict(bytes=str(stat.st_size),mtimeNs=str(stat.st_mtime_ns))
 if not p.name.startswith('too-large'):
  h=hashlib.sha256()
  with p.open('rb') as f:
   while block:=f.read(4*1024**2):h.update(block)
  record['sha256']=h.hexdigest()
 records[p.name]=record
(root.parent/'fixture-oracles.json').write_text(json.dumps(dict(videos=videos,files=records,password=password.decode(),payload=payload.decode(),largePdfPaddingMiB=96),indent=2),encoding='utf-8')
print(json.dumps(dict(passed=True,videos=videos,files=len(records))))

"""Known OOXML/PDF/WAV fixtures; creates a new owned source directory only."""
from pathlib import Path
import sys,json,hashlib,wave,struct,zlib,zipfile
from docx import Document
from openpyxl import Workbook,load_workbook
from pptx import Presentation
def main():
 root=Path(sys.argv[1]).resolve();root.mkdir(parents=True,exist_ok=False)
 doc=Document();doc.add_heading('RICH_DOCX_ORACLE',0);doc.add_paragraph('Known synthetic document content.');doc.save(root/'known.docx')
 book=Workbook();sheet=book.active;sheet.title='Known';sheet.append(['RICH_XLSX_ORACLE','Value']);sheet.append(['one',17]);sheet.append(['two',25]);book.save(root/'known.xlsx')
 slides=Presentation();slide=slides.slides.add_slide(slides.slide_layouts[1]);slide.shapes.title.text='RICH_PPTX_ORACLE';slide.placeholders[1].text='Known synthetic slide content.';slides.save(root/'known.pptx')
 text=b'BT /F1 18 Tf 72 700 Td (RICH_PDF_ORACLE) Tj ET'
 objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length '+str(len(text)).encode()+b' >>\nstream\n'+text+b'\nendstream']
 data=bytearray(b'%PDF-1.4\n');offsets=[]
 for i,obj in enumerate(objects,1):offsets.append(len(data));data+=str(i).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
 xref=len(data);data+=b'xref\n0 6\n0000000000 65535 f \n'
 for off in offsets:data+=f'{off:010d} 00000 n \n'.encode()
 data+=f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode();(root/'known.pdf').write_bytes(data)
 with wave.open(str(root/'known.wav'),'wb') as f:f.setnchannels(1);f.setsampwidth(2);f.setframerate(8000);f.writeframes(struct.pack('<h',0)*4000)
 (root/'known.drawio').write_text('<mxfile><diagram name="Synthetic"/></mxfile>',encoding='utf-8')
 (root/'broken.docx').write_bytes(b'SYNTHETIC_NOT_A_ZIP')
 (root/'known.txt').write_text('RICH_TEXT_ORACLE\n中文原始文本\n',encoding='utf-8')
 (root/'known.csv').write_text('Name,Value\nRICH_CSV_ORACLE,42\n',encoding='utf-8')
 (root/'known.rtf').write_bytes(br'{\rtf1\ansi RICH_RTF_ORACLE\par Known synthetic rich text.}')
 with zipfile.ZipFile(root/'known.zip','w',compression=zipfile.ZIP_DEFLATED) as archive:archive.writestr('RICH_ZIP_ORACLE.txt','Known nested archive content.\n')
 def chunk(kind,data):return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
 scanlines=b''.join(b'\x00'+b'\xff\x00\x00'*8+b'\x00\x00\xff'*8 for _ in range(8))
 png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',16,8,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(scanlines))+chunk(b'IEND',b'');(root/'known.png').write_bytes(png)
 assert Document(root/'known.docx').paragraphs[0].text=='RICH_DOCX_ORACLE'
 assert load_workbook(root/'known.xlsx').active['B2'].value==17
 assert Presentation(root/'known.pptx').slides[0].shapes.title.text=='RICH_PPTX_ORACLE'
 result={p.name:{'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in root.iterdir() if p.is_file()}
 (root.parent/'fixture-manifest.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8');print(json.dumps({'passed':True,'files':list(result)}))
if __name__=='__main__':main()

/** New synthetic fixtures. Browser encoders + independent OpenCV/7z oracles. */
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile, open, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const version = JSON.parse(await readFile('package.json', 'utf8')).version,
  receiptDir = process.env.MAILUO_PREVIEW_RECEIPT_DIR ?? 'artifacts',
  root = await mkdtemp(resolve('.work', 'media-archive-')),
  source = join(root, 'source');
await mkdir(source);
const env = { ...process.env, MAILUO_DATA_ROOT: join(root, 'encoder-workspace') } as Record<
  string,
  string
>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('.')], env });
try {
  const page = await app.firstWindow();
  await page.locator('.case-switch').waitFor();
  for (const [name, mime] of [
    ['known.mp4', 'video/mp4;codecs=avc1.42001E'],
    ['known.webm', 'video/webm;codecs=vp8'],
  ]) {
    const result = (await page.evaluate(`(async()=>{
   const mime=${JSON.stringify(mime)};if(!MediaRecorder.isTypeSupported(mime))return {supported:false,mime};
   const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;const ctx=canvas.getContext('2d');
   ctx.fillStyle='rgb(224,32,32)';ctx.fillRect(0,0,160,90);const stream=canvas.captureStream(15),recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:160000}),chunks=[];
   const started=performance.now();const timer=setInterval(()=>{const time=(performance.now()-started)/1000;ctx.fillStyle=time<0.9?'rgb(224,32,32)':time<1.8?'rgb(32,224,32)':'rgb(32,32,224)';ctx.fillRect(0,0,160,90);},60);
   await new Promise((resolve,reject)=>{recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=e=>reject(new Error('Fixture encode failed'));recorder.onstop=resolve;recorder.start(200);setTimeout(()=>recorder.stop(),3200);});
   clearInterval(timer);stream.getTracks().forEach(t=>t.stop());const bytes=new Uint8Array(await new Blob(chunks,{type:mime}).arrayBuffer());let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return {supported:true,mime,base64:btoa(binary)};
  })()`)) as any;
    assert(result.supported, `Encoder unavailable: ${mime}`);
    await writeFile(join(source, name), Buffer.from(result.base64, 'base64'));
  }
  console.log('Encoding a real >64MiB VP8 payload (bounded to 60 seconds).');
  const large = await open(join(source, 'large.webm'), 'wx');
  try {
    await page.exposeFunction('fixtureChunk', async (base64: string) => {
      await large.write(Buffer.from(base64, 'base64'));
    });
    const recording = (await page.evaluate(`(async()=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;const ctx=canvas.getContext('2d'),image=ctx.createImageData(640,360);let seed=17,total=0,stopped=0,pending=Promise.resolve();
      const stream=canvas.captureStream(24),recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:25000000}),started=performance.now();
      const timer=setInterval(()=>{for(let i=0;i<image.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;image.data[i]=seed>>>24;image.data[i+1]=(seed>>>16)&255;image.data[i+2]=(seed>>>8)&255;image.data[i+3]=255;}ctx.putImageData(image,0,0);const seconds=(performance.now()-started)/1000;ctx.fillStyle=seconds<0.9?'rgb(224,32,32)':seconds<1.8?'rgb(32,224,32)':'rgb(32,32,224)';ctx.fillRect(64,32,32,32);},40);
      await new Promise((resolve,reject)=>{recorder.onerror=()=>reject(new Error('Large encoder failed'));recorder.ondataavailable=e=>{if(!e.data.size)return;total+=e.data.size;pending=pending.then(()=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>window.fixtureChunk(String(reader.result).split(',')[1]).then(resolve,reject);reader.onerror=reject;reader.readAsDataURL(e.data);}));if(total>72*1024*1024&&recorder.state==='recording')recorder.stop();};recorder.onstop=()=>{stopped=performance.now();resolve();};recorder.start(500);setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},60000);});
      clearInterval(timer);stream.getTracks().forEach(t=>t.stop());await pending;return {durationMs:stopped-started,totalBytes:total,width:640,height:360};
    })()`)) as any;
    assert(
      (await stat(join(source, 'large.webm'))).size > 64 * 1024 * 1024,
      'Encoder did not produce enough real payload',
    );
    await writeFile(join(root, 'large-recording.json'), JSON.stringify(recording, null, 2));
    console.log(JSON.stringify(recording));
  } finally {
    await large.close();
  }
} finally {
  await app.close();
}
execFileSync('python', [resolve('scripts/synthetic-media-archive.py'), source], {
  stdio: 'inherit',
});
await writeFile(
  join(receiptDir, `media-${version}-fixtures.json`),
  JSON.stringify(
    {
      root,
      source,
      producer: 'Electron MediaRecorder / Python / 7z',
      independentOracle: 'OpenCV decoded frames / 7z archive contents',
      newCollectionExecuted: false,
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ passed: true, root }));

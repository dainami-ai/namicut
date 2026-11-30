import {app,protocol,BrowserWindow} from 'electron';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createServer} from 'node:http';
import {createSocket} from 'node:dgram';
import {execFileSync} from 'node:child_process';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import {hostileMotion} from './hostile-motion';
import {configureMotionRuntime,configureMediaRuntime,frameDocument,motionCsp} from '../packages/motion';
import {isolateMotionFrames,motionConnections} from '../packages/motion/isolation';
import {packageAsset} from '../packages/motion/source-package';
import {mediaResponse} from '../packages/project-core/media-response';
import {prepareCompositionMedia} from '../packages/motion/prepare-media';
import {renderMotion} from '../packages/motion/export';
import {createProject,apply} from '../packages/project-core';
protocol.registerSchemesAsPrivileged([{scheme:'nami-motion',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'namicut-path-isolation-'))),root=path.join(base,'project');
 let udpHits=0,tcpConnections=0;const hits:string[]=[],udp=createSocket('udp4');udp.on('message',()=>udpHits++);await new Promise<void>(r=>udp.bind(0,'127.0.0.1',r));
 const server=createServer((q,r)=>{hits.push(q.url!);r.end('canary')});server.on('connection',()=>tcpConnections++);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  const m=await hostileMotion(root,base,`http://127.0.0.1:${(server.address() as any).port}`,udp.address().port);
  const runtime=await fs.readFile('node_modules/@hyperframes/core/dist/hyperframe.runtime.iife.js','utf8');configureMotionRuntime(runtime);configureMediaRuntime(await fs.readFile('dist/motion-media.js','utf8'));
  // Mount the same React MotionPlayer used by the library and editor, with the
  // production player/runtime/preload and a real hostile pinned composition.
  const preview=new BrowserWindow({show:false,width:320,height:180,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,offscreen:true,preload:path.resolve('dist/preload.cjs'),partition:'motion-preview-isolation'}});
  isolateMotionFrames(preview.webContents);
  const renderer=await fs.readFile('dist/motion-preview-test.js','utf8');
  preview.webContents.session.protocol.handle('nami-motion',async request=>{
   const u=new URL(request.url);
   if(u.hostname==='test')return new Response(`<html><style>html,body,#root{margin:0;width:100%;height:100%}</style><div id="root"></div><script>window.motion=${JSON.stringify(m).replace(/</g,'\\u003c')};${renderer.replace(/<\/script/gi,'<\\/script')}</script></html>`,{headers:{'content-type':'text/html'}});
   if(u.hostname==='composition')return new Response(frameDocument(m),{headers:{'content-type':'text/html','Content-Security-Policy':motionCsp(m),'Connection-Allowlist':motionConnections(`nami-motion://asset/${m.package!.id}/`)}});
   try{const [id,...parts]=u.pathname.slice(1).split('/').map(decodeURIComponent);return await mediaResponse(await packageAsset(root,[m.package!],id,parts.join('/')),request);}catch{return new Response(null,{status:404})}
  });
  try{
   await preview.loadURL('nami-motion://test/index.html');
   await preview.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(window.previewStatus?.kind==='ready'){clearInterval(timer);resolve(true)}else if(window.previewStatus?.kind==='error'||Date.now()-start>15000){clearInterval(timer);reject(Error(JSON.stringify(window.previewStatus)))}},20)})`);
   await preview.webContents.executeJavaScript('window.renderPreview(true)');await new Promise(r=>setTimeout(r,250));
   assert.equal(await preview.webContents.executeJavaScript("document.querySelector('hyperframes-player').paused"),false,'production player must actually be playing');
   const png=(await preview.webContents.capturePage()).toPNG(),pixels=await sharp(png).raw().toBuffer({resolveWithObject:true}),index=(5*pixels.info.width+5)*pixels.info.channels;
   assert.deepEqual([...pixels.data.subarray(index,index+3)],[255,255,255]);assert.deepEqual(hits,[]);assert.equal(udpHits,0);assert.equal(tcpConnections,0);
   console.log(JSON.stringify({surface:'production MotionPlayer preview and playback',status:'PASS',networkRequests:hits,udpPackets:udpHits,tcpConnections,localAsset:'loaded',foreignAndSymlink:'blocked'}));
  }finally{preview.destroy();}
  // Exercise the production preparer even after the intentionally denied media is removed.
  m.source+='<!-- <video> -->';const prepared=await prepareCompositionMedia(m,root);assert.deepEqual(prepared.media,[]);assert.equal(udpHits,0);assert.equal(tcpConnections,0);
  console.log(JSON.stringify({surface:'prepareCompositionMedia',status:'PASS',networkRequests:hits,udpPackets:udpHits,tcpConnections}));
  const p=apply({...createProject('Electron security'),canvas:{width:320,height:180,fps:4,background:'#15181d'}},{type:'motion',motion:m,start:0},0);p.clips[0].duration=1500000;
  const output=await renderMotion(p,p.clips[0],path.join(root,'.cache','frames'),()=>{},undefined,runtime);
  const png=execFileSync('ffmpeg',['-v','error','-i',output,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);const pixels=await sharp(png).raw().toBuffer({resolveWithObject:true}),index=(5*pixels.info.width+5)*pixels.info.channels;
  assert.deepEqual([...pixels.data.subarray(index,index+3)],[255,255,255]);assert.deepEqual(hits,[]);assert.equal(udpHits,0);assert.equal(tcpConnections,0);
  console.log(JSON.stringify({surface:'renderMotion Electron capture',status:'PASS',networkRequests:hits,udpPackets:udpHits,tcpConnections,localAsset:'loaded',foreignAndSymlink:'blocked'}));
 }finally{server.close();udp.close();await fs.rm(base,{recursive:true,force:true});}
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});

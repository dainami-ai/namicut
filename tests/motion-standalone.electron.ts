// Plays agent-written graphics in the production MotionPlayer and reads the pixels while playing, not after a seek.
import {app,protocol,BrowserWindow} from 'electron';
import {promises as fs} from 'node:fs';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import {configureMotionRuntime,configureMediaRuntime,frameDocument,motionCsp,template} from '../packages/motion';
import {renderMotion} from '../packages/motion/export';
import {createProject,apply} from '../packages/project-core';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {isolateMotionFrames,motionConnections} from '../packages/motion/isolation';
protocol.registerSchemesAsPrivileged([{scheme:'nami-motion',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
app.on('window-all-closed',()=>{});
// The picture's brightness is the graphic's own time.
const body='<body style="margin:0"><div id="v" style="position:absolute;inset:0;background:#000"></div>';
const paint="const v=document.getElementById('v');function seek(t){const c=Math.round(Math.min(5,Math.max(0,t))*50);v.style.background='rgb('+c+','+c+','+c+')'}";
const variants:Record<string,string>={
  'array without a root':`<!doctype html><html>${body}<script>${paint};window.__timelines=[{seek}];seek(0);</script></body></html>`,
  'named without a root':`<!doctype html><html>${body}<script>${paint};window.__timelines={main:{seek}};seek(0);</script></body></html>`,
  'root with a seek-only timeline':`<!doctype html><html><body style="margin:0"><div data-composition-id="main" data-width="320" data-height="180" data-start="0" data-duration="5" style="position:absolute;inset:0"><div id="v" style="position:absolute;inset:0;background:#000"></div></div><script>${paint};window.__timelines={main:{seek}};seek(0);</script></body></html>`,
  'root without a length':`<!doctype html><html><body style="margin:0"><div data-composition-id="main" style="position:absolute;inset:0"><div id="v" style="position:absolute;inset:0;background:#000"></div></div><script>${paint};window.__timelines={main:{seek}};seek(0);</script></body></html>`,
  'root with another name':`<!doctype html><html><body style="margin:0"><div data-composition-id="intro" data-duration="5" style="position:absolute;inset:0"><div id="v" style="position:absolute;inset:0;background:#000"></div></div><script>${paint};window.__timelines={main:{seek}};seek(0);</script></body></html>`,
  'css motion without a root':`<!doctype html><html><style>@keyframes g{from{background:#000}to{background:rgb(250,250,250)}}</style><body style="margin:0"><div style="position:absolute;inset:0;animation:g 5s linear both"></div></body></html>`,
  'still card':`<!doctype html><html><body style="margin:0"><div style="position:absolute;inset:0;background:rgb(90,90,90)"></div></body></html>`,
};
app.whenReady().then(async()=>{
  const runtime=await fs.readFile('dist/hyperframes.runtime.js','utf8');configureMotionRuntime(runtime);
  configureMediaRuntime(await fs.readFile('dist/motion-media.js','utf8'));
  const renderer=await fs.readFile('dist/motion-preview-test.js','utf8'),failed:string[]=[];
  await Promise.all(Object.entries(variants).map(async([name,source])=>{
    const m={...template('clear-title'),source,parameters:{}};
    const win=new BrowserWindow({show:false,width:320,height:180,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,offscreen:true,partition:'standalone-'+m.id}});
    isolateMotionFrames(win.webContents);
    win.webContents.session.protocol.handle('nami-motion',async request=>{
      const u=new URL(request.url);
      if(u.hostname==='test')return new Response(`<html><style>html,body,#root{margin:0;width:100%;height:100%}</style><div id="root"></div><script>window.motion=${JSON.stringify(m).replace(/</g,'\\u003c')};${renderer.replace(/<\/script/gi,'<\\/script')}</script></html>`,{headers:{'content-type':'text/html'}});
      return new Response(frameDocument(m,runtime),{headers:{'content-type':'text/html','Content-Security-Policy':motionCsp(m),'Connection-Allowlist':motionConnections()}});
    });
    const level=async()=>{const p=await sharp((await win.webContents.capturePage()).toPNG()).raw().toBuffer({resolveWithObject:true});return p.data[(90*p.info.width+160)*p.info.channels]};
    const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
    try{
      await win.loadURL('nami-motion://test/index.html');
      await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(window.previewStatus?.kind==='ready'){clearInterval(timer);resolve(true)}else if(window.previewStatus?.kind==='error'||Date.now()-start>15000){clearInterval(timer);reject(Error(JSON.stringify(window.previewStatus)))}},20)})`);
      await wait(150);
      const still=await level();
      await win.webContents.executeJavaScript('window.renderPreview(true)');
      const playing:number[]=[];
      for(let i=0;i<5;i++){await wait(200);playing.push(await level())}
      await win.webContents.executeJavaScript('window.renderPreview(false)');await wait(300);
      const paused=[await level()];await wait(300);paused.push(await level());
      const moves=playing.every((v,i)=>name==='still card'?v===90:v>(i?playing[i-1]:still));
      console.log(JSON.stringify({graphic:name,still,playing,paused,status:moves&&paused[0]===paused[1]?'PASS':'FROZEN'}));
      if(!moves||paused[0]!==paused[1])failed.push(name);
    }catch(error){console.log(JSON.stringify({graphic:name,status:'ERROR',error:String(error)}));failed.push(name)}
    finally{win.destroy()}
  }));
  // The export has to show the same movement as the player.
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'namicut-standalone-')));
  for(const [name,source] of Object.entries(variants)){
    const p=apply({...createProject('Graphic'),canvas:{width:320,height:180,fps:10,background:'#15181d'}},{type:'motion',motion:{...template('clear-title'),source,parameters:{},duration:2000000},start:0},0);
    p.clips[0].duration=2000000;
    try{
      const file=await renderMotion(p,p.clips[0],path.join(root,'frames'),()=>{},undefined,runtime);
      const px=execFileSync('ffmpeg',['-v','error','-i',file,'-vf','crop=1:1:160:40','-pix_fmt','rgba','-f','rawvideo','-']);
      const levels=[2,8,14,18].map(i=>px[i*4]);
      const moves=levels.every((v,i)=>name==='still card'?v===90:!i||v>levels[i-1]);
      console.log(JSON.stringify({graphic:name,exported:levels,status:moves?'PASS':'FROZEN'}));
      if(!moves)failed.push('export '+name);
    }catch(error){console.log(JSON.stringify({graphic:name,status:'ERROR',error:String(error)}));failed.push('export '+name)}
  }
  await fs.rm(root,{recursive:true,force:true});
  assert.deepEqual(failed,[]);
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});

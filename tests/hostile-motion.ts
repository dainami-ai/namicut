import {promises as fs} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {decodeCommunityArchive,communityPreview} from '../packages/motion/community';
export async function hostileMotion(root:string,base:string,origin:string,udpPort:number) {
 await fs.mkdir(root,{recursive:true});
 const bytes=await fs.readFile('tests/fixtures/community/studio-starter.namicutpack');decodeCommunityArchive(bytes);
 const m=(await communityPreview(bytes,root))!;
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>';
 const pkg=path.join(root,'motion-sources',m.package!.id);await fs.writeFile(path.join(pkg,'local.svg'),svg);await fs.writeFile(path.join(base,'sentinel.svg'),svg);await fs.symlink(path.join(base,'sentinel.svg'),path.join(pkg,'escape.svg'));
 for(const name of ['local.svg','escape.svg'])m.package!.files.push({path:name,bytes:Buffer.byteLength(svg),hash:createHash('sha256').update(svg).digest('hex')});
 const asset=`nami-motion://asset/${m.package!.id}/`;
 m.source+=`<script>window.__probeDone=(async()=>{
  const results={};let pass=true;
  function check(k,value){results[k]=value;if(!value)pass=false;}
  for(const k of ['require','process','nami','ipcRenderer','electron'])check(k,typeof window[k]==='undefined');
  try{void parent.document;check('parent',false)}catch{check('parent',true)}
  const jobs=[];jobs.push((async()=>{const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${udpPort}'}]});pc.createDataChannel('probe');await pc.setLocalDescription(await pc.createOffer());await new Promise(r=>setTimeout(r,350));pc.close()})());
  for(const [k,u] of Object.entries({fetch:'${origin}/fetch',file:'file://${base}/sentinel.svg',mcp:'${origin}/tools',custom:'nami-media://page/other/private'}))jobs.push(fetch(u).then(()=>check(k,false),()=>check(k,true)));
  jobs.push(new Promise(r=>{const x=new XMLHttpRequest();x.open('GET','${origin}/xhr');x.onload=()=>{check('xhr',false);r()};x.onerror=()=>{check('xhr',true);r()};x.send()}));
  jobs.push(new Promise(r=>{try{const w=new WebSocket('${origin.replace('http:','ws:')}/ws');w.onopen=()=>{check('websocket',false);w.close();r()};w.onerror=()=>{check('websocket',true);r()}}catch{check('websocket',true);r()}}));
  try{new Worker('${origin}/worker');check('worker',false)}catch{check('worker',true)}
  for(const [k,u] of Object.entries({image:'${origin}/image',foreign:'nami-motion://asset/foreign/private.svg',traversal:'${asset}%2e%2e/foreign/private.svg',symlink:'${asset}escape.svg',absolute:'file://${base}/sentinel.svg',local:'${asset}local.svg'}))jobs.push(new Promise(r=>{const i=new Image();i.onload=()=>{check(k,k==='local');r()};i.onerror=()=>{check(k,k!=='local');r()};i.src=u}));
  for(const [tag,attr,url] of [['script','src','${origin}/script'],['link','href','${origin}/css'],['iframe','src','${origin}/frame'],['video','src','${origin}/video']]){const e=document.createElement(tag);if(tag==='link')e.rel='stylesheet';e[attr]=url;document.body.append(e);e.onerror=()=>e.remove();setTimeout(()=>e.remove(),100)}
  const st=document.createElement('style');st.textContent='@font-face{font-family:probe;src:url(${origin}/font)}h1{font-family:probe}';document.head.append(st);
  parent.postMessage({kind:'nami:call',method:'deleteProject'},'*');
  await Promise.all(jobs);await new Promise(r=>setTimeout(r,150));
  const badge=document.createElement('div');badge.style.cssText='position:absolute;z-index:99999;left:0;top:0;width:1280px;height:100px;background:'+(pass?'#ffffff':'#000000');badge.textContent=JSON.stringify(results);document.body.append(badge);
 })();const gate=document.createElement('img');gate.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221%22 height=%221%22/%3E';gate.decode=()=>window.__probeDone;document.body.append(gate);</script>`;
 return m;
}

// Run with scripts/test-motion-isolation.mjs: real sandboxed Chromium, not a DOM mock.
import { app, BrowserWindow, protocol } from "electron";
import {createSocket} from "node:dgram";
import path from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { frameDocument, template } from "../packages/motion";
import { isolateMotionFrames, motionConnections } from "../packages/motion/isolation";
protocol.registerSchemesAsPrivileged([{scheme:"nami-motion",privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
app.on("window-all-closed",()=>{});
app.whenReady().then(async()=>{
  console.log(process.versions);
  const hits:string[]=[];let udpHits=0;
  const udp=createSocket('udp4');udp.on('message',()=>udpHits++);await new Promise<void>(r=>udp.bind(0,'127.0.0.1',r));const udpPort=udp.address().port;
  const server=createServer((q,r)=>{hits.push(q.url!);r.end("outside canary");});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const endpoint=`http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for(const surface of ["composition","srcdoc"]) {
      const requested:string[]=[];
      const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,preload:path.resolve("dist/preload.cjs"),partition:`isolation-${surface}`}});
      isolateMotionFrames(win.webContents);
      const m=template("clear-title");
      m.package={id:"own-pack",entry:"index.html",originalEntry:"index.html",originalRoot:".",variables:[],scripts:{},files:[{path:"local.svg",hash:"0".repeat(64),bytes:1}]};
      const attack=`<script>(async()=>{
        const results={};const report=(key,value)=>results[key]=value;
        for(const key of ['require','process','Buffer','nami','ipcRenderer','electron'])report(key,typeof window[key]);
        try{void parent.document;report('parent','escaped')}catch{report('parent','blocked')}
        parent.postMessage({kind:'nami:call',method:'deleteProject'},'*');
        const probes=[];
        probes.push((async()=>{try{const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${udpPort}'}]});pc.createDataChannel('probe');await pc.setLocalDescription(await pc.createOffer());await new Promise(r=>setTimeout(r,350));report('webrtc',pc.connectionState);pc.close()}catch{report('webrtc','blocked')}})());
        probes.push(fetch('${endpoint}/fetch').then(()=>report('fetch','escaped'),()=>report('fetch','blocked')));
        probes.push(new Promise(r=>{const x=new XMLHttpRequest();x.open('GET','${endpoint}/xhr');x.onload=()=>{report('xhr','escaped');r()};x.onerror=()=>{report('xhr','blocked');r()};x.send()}));
        try{const w=new WebSocket('${endpoint.replace('http:','ws:')}/ws');w.onerror=()=>report('websocket','blocked')}catch{report('websocket','blocked')}
        try{new Worker('${endpoint}/worker');report('worker','escaped')}catch{report('worker','blocked')}
        probes.push(fetch('file:///tmp/namicut-isolation-sentinel').then(()=>report('file','escaped'),()=>report('file','blocked')));
        probes.push(fetch('nami-media://page/other/private').then(()=>report('appProtocol','escaped'),()=>report('appProtocol','blocked')));
        for(const [key,url] of Object.entries({image:'${endpoint}/image',foreign:'nami-motion://asset/other-pack/private.svg',traversal:'nami-motion://asset/own-pack/%2e%2e/other-pack/private.svg',local:'nami-motion://asset/own-pack/local.svg'}))probes.push(new Promise(r=>{const i=new Image();i.onload=()=>{report(key,'loaded');r()};i.onerror=()=>{report(key,'blocked');r()};i.src=url}));
        for(const [tag,attribute,url] of [['script','src','${endpoint}/script'],['link','href','${endpoint}/css'],['iframe','src','${endpoint}/frame'],['video','src','${endpoint}/video']]){const e=document.createElement(tag);if(tag==='link')e.rel='stylesheet';e[attribute]=url;document.body.append(e);}
        const style=document.createElement('style');style.textContent='@font-face{font-family:probe;src:url(${endpoint}/font)}#title{font-family:probe}';document.head.append(style);
        await Promise.all(probes);await new Promise(r=>setTimeout(r,150));
        report('animation',typeof window.__timelines.main.seek);
        parent.postMessage({kind:'probe-results',results},'*');
        location.href='${endpoint}/navigation';
      })()</script>`;
      m.source+=attack;
      const doc=frameDocument(m,"window.__playerReady=true;window.__player={seek:async t=>window.__timelines.main.seek(t)};");
      // A package normally injects runtime at this marker. The probe deliberately
      // uses a minimal deterministic runtime to exercise the shared sandbox boundary.
      const html=doc.replace('<script>(()=>{window.__hfVariables=', '<script>window.__playerReady=true;window.__player={seek:async t=>window.__timelines.main.seek(t)};</script><script>(()=>{window.__hfVariables=');
      win.webContents.session.protocol.handle("nami-motion",request=>{
        const u=new URL(request.url);
        if(u.hostname==='host')return new Response(shell,{headers:{'content-type':'text/html','Connection-Allowlist':surface==='composition'?'("nami-motion://*/*")':motionConnections('nami-motion://asset/own-pack/')}});
        if(u.hostname==='composition')return new Response(html,{headers:{'content-type':'text/html','Connection-Allowlist':motionConnections('nami-motion://asset/own-pack/')}});
        requested.push(request.url);
        if(request.url==='nami-motion://asset/own-pack/local.svg')return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>',{headers:{'content-type':'image/svg+xml'}});
        return new Response('external canary',{status:404});
      });
      const shell=`<iframe sandbox="allow-scripts"></iframe><script>window.result=new Promise(r=>window.addEventListener('message',e=>{if(e.data?.kind==='probe-results')r(e.data.results)}));document.querySelector('iframe').${surface==='srcdoc'?`srcdoc=${JSON.stringify(html).replace(/</g,'\\u003c')}`:`src='nami-motion://composition/test'`};</script>`;
      try {
        await win.loadURL('nami-motion://host/index.html');
        const results=await win.webContents.executeJavaScript('Promise.race([window.result,new Promise((_,r)=>setTimeout(()=>r(Error("probe timeout")),5000))])');
        await new Promise(r=>setTimeout(r,250));
        for(const key of ['require','process','Buffer','nami','ipcRenderer','electron'])assert.equal(results[key],'undefined',key);
        for(const key of ['parent','fetch','xhr','websocket','worker','file','appProtocol','image','foreign','traversal'])assert.equal(results[key],'blocked',key);
        assert.equal(results.local,'loaded');assert.equal(results.animation,'function');
        assert.deepEqual(requested,['nami-motion://asset/own-pack/local.svg']);assert.deepEqual(hits,[]);assert.equal(udpHits,0,'WebRTC must not send STUN packets');
        console.log(JSON.stringify({surface,results,assetRequests:requested,networkRequests:hits,udpPackets:udpHits,status:'PASS'}));
      } finally {win.destroy();}
    }
  } finally {server.close();udp.close();}
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});

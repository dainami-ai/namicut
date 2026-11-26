import {hostileMotion} from './hostile-motion';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createSocket} from 'node:dgram';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {execFileSync} from 'node:child_process';
import {renderHyperframesMotion} from '../packages/motion/hyperframes-export';
import {createProject,apply} from '../packages/project-core';
const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'namicut-export-isolation-')));
let udpHits=0;const udp=createSocket('udp4');udp.on('message',()=>udpHits++);await new Promise<void>(r=>udp.bind(0,'127.0.0.1',r));const udpPort=udp.address().port;
const hits:string[]=[];const server=createServer((q,r)=>{hits.push(q.url!);r.end('outside canary')});
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${(server.address() as any).port}`;
try{
 const root=path.join(base,'project'),m=await hostileMotion(root,base,origin,udpPort);
 const p=apply({...createProject('Security export'),canvas:{width:320,height:180,fps:4,background:'#15181d'}},{type:'motion',motion:m,start:0},0),clip=p.clips[0];
 const runtime=await fs.readFile('node_modules/@hyperframes/core/dist/hyperframe.runtime.iife.js','utf8');
 const output=await renderHyperframesMotion(p,clip,root,{cacheRoot:path.join(base,'cache'),runtime,captureRange:{start:1000000,end:1500000}});
 const png=execFileSync('ffmpeg',['-v','error','-i',output,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);const pixels=await sharp(png).raw().toBuffer({resolveWithObject:true});const index=(5*pixels.info.width+5)*pixels.info.channels;
 assert.deepEqual([...pixels.data.subarray(index,index+3)],[255,255,255],'all hostile probes must complete and report blocked; local asset must load');assert.deepEqual(hits,[]);assert.equal(udpHits,0);
 console.log(JSON.stringify({surface:'renderHyperframesMotion',status:'PASS',networkRequests:hits,udpPackets:udpHits,localAsset:'loaded',foreignAndSymlink:'blocked',globalsAndParent:'blocked',outputFrames:2}));
 // A self-navigation can replace the child document. Either refuse the render or
 // retain the composition; it must never reach the network (including redirects).
 m.source+=`<script>setTimeout(()=>location.href='${origin}/redirect',100)</script>`;
 const navProject={...p,motions:[m]};
 let result='rendered';try{await renderHyperframesMotion(navProject,clip,root,{cacheRoot:path.join(base,'nav-cache'),runtime,captureRange:{start:1000000,end:1500000}})}catch{result='render refused'}
 assert.deepEqual(hits,[]);assert.equal(udpHits,0);console.log(JSON.stringify({surface:'export child navigation',status:'PASS',result,networkRequests:hits}));
}finally{server.close();udp.close();await fs.rm(base,{recursive:true,force:true});}

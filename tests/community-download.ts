import {createServer} from 'node:https';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fetchCommunityArchive,decodeCommunityArchive} from '../packages/motion/community';
const cert=process.env.NAMI_TEST_CERT_DIR!;
const entry=JSON.parse(await fs.readFile('assets/community/catalogue.json','utf8'))[0],bytes=await fs.readFile(path.join('assets/community',entry.fallbackArtifact));
let mode='success',received=0;let onRequest:(()=>void)|undefined;
const server=createServer({cert:await fs.readFile(path.join(cert,'cert.pem')),key:await fs.readFile(path.join(cert,'key.pem'))},(q,r)=>{
 received++;if(mode==='slow'){r.writeHead(200);r.write(bytes.subarray(0,8));onRequest?.();return;}
 if(mode==='failure'){r.writeHead(503);r.end();return;}
 if(mode==='redirect'){r.writeHead(302,{location:'/target'});r.end();return;}
 if(mode==='bad-redirect'){r.writeHead(302,{location:'https://['});r.end();return;}
 r.end(mode==='corrupt'?Buffer.from('wrong bytes'):bytes);
});
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
const remote={...entry,bundled:false,fallbackArtifact:undefined,artifact:`https://localhost:${(server.address() as any).port}/pack`};
try{
 const loaded=await fetchCommunityArchive(remote,'');assert.equal(decodeCommunityArchive(loaded).index.id,entry.id);
 mode='failure';await assert.rejects(fetchCommunityArchive(remote,''),/503/);
 mode='corrupt';await assert.rejects(fetchCommunityArchive(remote,''),/checksum/);
 mode='redirect';const before=received;await assert.rejects(fetchCommunityArchive(remote,''));assert.equal(received,before+1,'redirect must not be followed');
 mode='bad-redirect';await assert.rejects(fetchCommunityArchive({...remote,fallbackArtifact:entry.fallbackArtifact},path.resolve('assets/community')),/redirect is not permitted/);
 mode='slow';const abort=new AbortController();onRequest=()=>abort.abort();await assert.rejects(fetchCommunityArchive(remote,'',abort.signal));
 mode='success';assert.deepEqual(await fetchCommunityArchive(remote,''),bytes);
 await new Promise<void>(r=>server.close(()=>r()));await assert.rejects(fetchCommunityArchive(remote,''));
 assert.deepEqual(await fetchCommunityArchive({...remote,fallbackArtifact:entry.fallbackArtifact},path.resolve('assets/community')),bytes);
 assert.deepEqual(await fetchCommunityArchive(entry,path.resolve('assets/community'),undefined,true),bytes);
 console.log(JSON.stringify({status:'PASS',transport:'real HTTPS with locally trusted test certificate',checks:['download','503','corrupt checksum','redirect refused','cancel mid-download','retry','offline download error','offline bundled reuse']}));
}finally{server.closeAllConnections();server.close();}

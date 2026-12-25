import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {ProjectStore} from '../packages/project-core/store';
import {grantInstructionDestination} from '../packages/motion/instruction-save';
import {archiveLimits,decodeCommunityArchive,encodeCommunityArchive,fetchCommunityArchive,installCommunity,installedCommunity,communityPreview} from '../packages/motion/community';
import {listLibrary} from '../packages/motion/catalogue';
import {loadLibraryGraphic,readPinnedStyle} from '../packages/motion/library-items';
import {pinLibraryInstruction} from '../packages/motion/library-instructions';
import {communityRedirectAllowed} from '../packages/motion/community';
import {allowMotionCaptureRequest} from '../packages/motion/isolation';
const bundled=path.resolve('assets/community');
test('public downloads allow only bounded GitHub release asset redirects over HTTPS',()=>{
 const release=new URL('https://github.com/creator/packs/releases/download/v1.0.0/example.namicutpack');
 assert(communityRedirectAllowed(release,new URL('https://release-assets.githubusercontent.com/example?signature=value')));
 for(const url of ['http://release-assets.githubusercontent.com/a','https://release-assets.githubusercontent.com.evil.test/a','https://user@release-assets.githubusercontent.com/a','https://release-assets.githubusercontent.com:444/a','https://127.0.0.1/a','https://example.com/a'])assert(!communityRedirectAllowed(release,new URL(url)),url);
 assert(!communityRedirectAllowed(new URL('https://github.com/creator/packs'),new URL('https://release-assets.githubusercontent.com/a')));
});
async function fixture(t:any){const base=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'community-')));t.after(()=>fs.rm(base,{recursive:true,force:true}));const workspace=path.join(base,'workspace'),dest=path.join(base,'library');await fs.mkdir(workspace);await fs.mkdir(dest);const store=new ProjectStore();await store.setWorkspace(workspace);await store.create('Community');const root=await grantInstructionDestination(workspace,dest);const entries=JSON.parse(await fs.readFile(path.join(bundled,'catalogue.json'),'utf8')).map((e:any)=>({...e,bundled:true,artifact:e.fallbackArtifact}));return {base,workspace,dest,store,root,entries};}
test('community originals install, discover, load and retain exact instructions and attribution offline',async t=>{
 const f=await fixture(t);
 for(const entry of f.entries){const bytes=await fetchCommunityArchive(entry,bundled);await installCommunity(f.workspace,f.root.id,bytes,null);const before=await installedCommunity(f.workspace,f.root.id,entry.id);assert.equal(before.index.provenance.license,'CC0-1.0');assert.equal((await installCommunity(f.workspace,f.root.id,bytes,'stale')).alreadyInstalled,true);assert.deepEqual(await installedCommunity(f.workspace,f.root.id,entry.id),before);}
 const list=await listLibrary(f.workspace,{});assert.equal(list.collections.length,3);assert.equal(list.items.filter(i=>i.kind==='instruction').length,3);
 const native=list.items.find(i=>i.kind==='graphic'&&i.native)!;const result=await loadLibraryGraphic(f.workspace,native.id,f.store.directory);assert.equal(result.motion.duration,3000000);assert.equal(result.motion.package?.provenance?.license,"CC0-1.0");
 const unsupported=list.items.find(i=>i.kind==='graphic'&&!i.native)!;await assert.rejects(loadLibraryGraphic(f.workspace,unsupported.id,f.store.directory),/adaptation/);
 const instructions=list.items.find(i=>i.kind==='instruction')!;const pin=await pinLibraryInstruction(f.workspace,instructions.id,f.store.directory);assert.match((await readPinnedStyle(f.store.directory,pin)).text,/NamiCut/);assert.equal(pin.provenance?.license,"CC0-1.0");
});
test('archive corruption, paths, duplicates, links and malformed base64 fail before publication',async t=>{
 const f=await fixture(t),bytes=await fs.readFile(path.join(bundled,'shorts-method.namicutpack'));
 assert.throws(()=>decodeCommunityArchive(bytes,'0'.repeat(64)),/checksum/);assert.throws(()=>decodeCommunityArchive(Buffer.from('not gzip')));
 for(const mutate of [(x:any)=>x.files[0].path='../outside',(x:any)=>x.files[0].path='/tmp/outside',(x:any)=>x.files[0].path='C:\\outside',(x:any)=>x.files.push(x.files[0]),(x:any)=>x.files[0].symlink='outside',(x:any)=>x.files[0].data+='!',(x:any)=>x.files[0].hash='0'.repeat(64)]){const e=JSON.parse(gunzipSync(bytes).toString());mutate(e);await assert.rejects(installCommunity(f.workspace,f.root.id,gzipSync(JSON.stringify(e)),null));}
 assert.deepEqual(await fs.readdir(f.dest),[]);
});
test('an instruction keeps its own attribution when its collection has a different author',async t=>{
 const f=await fixture(t),pack=decodeCommunityArchive(await fs.readFile(path.join(bundled,'shorts-method.namicutpack')));
 const file=pack.files.find(v=>v.path===pack.index.items[0].manifest)!;
 const manifest=JSON.parse(file.data.toString());manifest.provenance={author:'Guest author',license:'Example licence'};file.data=Buffer.from(JSON.stringify(manifest));
 await installCommunity(f.workspace,f.root.id,encodeCommunityArchive(pack.files),null);
 const item=(await listLibrary(f.workspace,{})).items.find(i=>i.kind==='instruction')!;
 const pin=await pinLibraryInstruction(f.workspace,item.id,f.store.directory);
 assert.equal(pin.provenance?.author,'Guest author');assert.equal(pin.provenance?.license,'Example licence');assert.equal(pin.provenance?.source,pack.index.provenance.source);
 await readPinnedStyle(f.store.directory,pin);
});
test('cancel then retry is atomic; updates are explicit and old source snapshots remain immutable',async t=>{
 const f=await fixture(t),bytes=await fs.readFile(path.join(bundled,'studio-starter.namicutpack'));
 const abort=new AbortController();abort.abort();await assert.rejects(installCommunity(f.workspace,f.root.id,bytes,null,abort.signal));assert.deepEqual(await fs.readdir(f.dest),[]);
 await installCommunity(f.workspace,f.root.id,bytes,null);const before=await installedCommunity(f.workspace,f.root.id,'studio-starter');const old=await fs.readFile(path.join(f.dest,'studio-starter/versions/1.0.0/graphics/focus/index.html'));
 const decoded=decodeCommunityArchive(bytes);decoded.index.version='1.1.0';decoded.files.find(v=>v.path==='collection.json')!.data=Buffer.from(JSON.stringify(decoded.index));const update=encodeCommunityArchive(decoded.files);
 assert.equal((await installedCommunity(f.workspace,f.root.id,'studio-starter')).index.version,'1.0.0');await assert.rejects(installCommunity(f.workspace,f.root.id,update,null),/changed/);
 await installCommunity(f.workspace,f.root.id,update,before.digest);assert.equal((await installedCommunity(f.workspace,f.root.id,'studio-starter')).index.version,'1.1.0');assert.deepEqual(await fs.readFile(path.join(f.dest,'studio-starter/versions/1.0.0/graphics/focus/index.html')),old);assert.equal((await listLibrary(f.workspace,{})).collections.length,1);
});
test('broken native dependencies leave no visible collection and a clean retry works',async t=>{
 const f=await fixture(t),bytes=await fs.readFile(path.join(bundled,'studio-starter.namicutpack')),pack=decodeCommunityArchive(bytes);pack.files.find(v=>v.path==='graphics/focus/index.html')!.data=Buffer.from('changed');
 await assert.rejects(installCommunity(f.workspace,f.root.id,encodeCommunityArchive(pack.files),null),/changed/);assert.equal((await listLibrary(f.workspace,{})).items.length,0);
 await installCommunity(f.workspace,f.root.id,bytes,null);assert.equal((await listLibrary(f.workspace,{})).items.length,2);
});
test('installer rejects a symlink destination escape without touching its target',async t=>{
 const f=await fixture(t),outside=path.join(f.base,'outside');await fs.mkdir(outside);await fs.symlink(outside,path.join(f.dest,'studio-starter'));await assert.rejects(installCommunity(f.workspace,f.root.id,await fs.readFile(path.join(bundled,'studio-starter.namicutpack')),null));assert.deepEqual(await fs.readdir(outside),[]);
});
test('capture policy blocks all child navigation including the trusted host and data documents',()=>{
 const entry='http://127.0.0.1:1/nonce/index.html',asset='http://127.0.0.1:1/nonce/asset/pack/image.png',assets=new Set([asset]);
 assert(allowMotionCaptureRequest(entry,true,true,entry,assets));assert(allowMotionCaptureRequest(asset,false,false,entry,assets));
 for(const url of [entry,asset,'data:text/html,test','file:///tmp/canary','http://127.0.0.1:2/tools'])assert(!allowMotionCaptureRequest(url,true,false,entry,assets));assert(!allowMotionCaptureRequest('http://127.0.0.1:1/nonce/asset/other/image.png',false,false,entry,assets));
});

test('archive expansion and file-count limits reject otherwise valid envelopes',async()=>{
 const bytes=await fs.readFile(path.join(bundled,'shorts-method.namicutpack')),json=gunzipSync(bytes);
 const oversized=Buffer.alloc(archiveLimits.expanded+1,0x20);json.copy(oversized);
 assert.throws(()=>decodeCommunityArchive(gzipSync(oversized)),/expanded size limit/);
 const envelope=JSON.parse(json.toString());envelope.files=Array.from({length:1501},(_,i)=>({...envelope.files[0],path:`file-${i}.txt`}));
 assert.throws(()=>decodeCommunityArchive(gzipSync(JSON.stringify(envelope))),/file count/);
});

test("A folder with matching item versions and custom graphic filenames survives installation", async t => {
  const f = await fixture(t);
  const entry = f.entries.find((e:any)=>e.id==="studio-starter");
  const {index,files} = decodeCommunityArchive(await fetchCommunityArchive(entry,bundled));
  const original = index.version;
  delete index.version;
  const graphic = index.items.find((i:any)=>i.kind==="graphic");
  const manifest = files.find(v=>v.path===graphic.manifest)!;
  graphic.manifest = manifest.path = path.posix.join(path.posix.dirname(manifest.path),"custom.json");
  const collection = files.find(v=>v.path==="collection.json")!;
  collection.data = Buffer.from(JSON.stringify(index));
  const bytes = encodeCommunityArchive(files);
  const result = await installCommunity(f.workspace,f.root.id,bytes,null);
  assert.equal(result.version,original);
  assert.equal(JSON.parse(collection.data.toString()).version,undefined);
  index.items.push({id:"other",version:"9.0.0",kind:"graphic",manifest:graphic.manifest});
  collection.data = Buffer.from(JSON.stringify(index));
  assert.throws(()=>encodeCommunityArchive(files),/Invalid collection index/);
});

// Prepare the community shelf: node scripts/build-shelf.mjs <packs-folder> <output-folder> [current catalogue.json]
// Nothing is uploaded. Every file is named after its own contents, so a published file never changes.
// Folders with a style become one item. Any other folder becomes one item per entry in its collection.json.
// Needs ffmpeg, for small preview films and the shape of each sound.
import {build} from 'esbuild';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
const [from,out,current]=process.argv.slice(2);
if(!from||!out)throw Error('Usage: node scripts/build-shelf.mjs <packs-folder> <output-folder> [current catalogue.json]');
for(const name of ['community','style-check','shelf'])await build({entryPoints:[`packages/motion/${name}.ts`],bundle:true,platform:'node',format:'esm',packages:'external',outfile:`dist/shelf-${name}.mjs`,logLevel:'error'});
const {encodeCommunityArchive}=await import('../dist/shelf-community.mjs'),{checkStyles,describeCheck}=await import('../dist/shelf-style-check.mjs'),{readShelf,shelfLimits}=await import('../dist/shelf-shelf.mjs');
const run=promisify(execFile),sha=b=>createHash('sha256').update(b).digest('hex'),ffmpeg=(args,o={})=>run('ffmpeg',['-v','error','-nostdin',...args],{maxBuffer:256*1024**2,...o});
const folder=path.join(out,'files'),films=path.join(out,'.films');
await fs.mkdir(folder,{recursive:true});await fs.mkdir(films,{recursive:true});
const written=new Set();
async function put(bytes,type) {
 const name=`${sha(bytes)}.${type}`;
 if(bytes.length>shelfLimits[type])throw Error(`A .${type} file is too large to share`);
 if(!written.has(name)){written.add(name);await fs.writeFile(path.join(folder,name),bytes);}
 return name;
}
async function files(root,at=''){
 const list=[];
 for(const e of (await fs.readdir(path.join(root,at),{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:1)){
  if(e.name.startsWith('.')||e.isDirectory()&&!at&&e.name==='check')continue;
  const name=path.posix.join(at,e.name);
  if(e.isDirectory())list.push(...await files(root,name));
  else if(e.isFile())list.push({path:name,data:await fs.readFile(path.join(root,name))});
  else throw Error(name+' is not a regular file');
 }
 return list;
}
/** A light copy for looking at. The full film stays in the pack. */
async function film(source) {
 const kept=path.join(films,sha(source)+'.mp4');
 if(!await fs.access(kept).then(()=>true,()=>false)){
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'shelf-'));
  try {
   await fs.writeFile(path.join(work,'in.mp4'),source);
   await ffmpeg(['-threads','4','-i',path.join(work,'in.mp4'),'-map_metadata','-1','-vf',"scale='if(gt(iw,ih),1280,720)':-2,fps=30",'-c:v','libx264','-preset','slow','-crf','27','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',path.join(work,'out.mp4')]);
   await fs.rename(path.join(work,'out.mp4'),kept).catch(()=>fs.copyFile(path.join(work,'out.mp4'),kept));
  }finally{await fs.rm(work,{recursive:true,force:true});}
 }
 return put(await fs.readFile(kept),'mp4');
}
const spoken=s=>s.replace(/\.(wav|mp3|m4a)$/i,'').replace(/[-_]+/g,' ').replace(/^./,c=>c.toUpperCase());
async function sound(file,name) {
 const type=path.extname(file.path).slice(1).toLowerCase();
 if(!['mp3','wav'].includes(type))throw Error(`${file.path}: use an mp3 or wav`);
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'shelf-'));let samples;
 try {
  await fs.writeFile(path.join(work,'in.'+type),file.data);
  const {stdout}=await ffmpeg(['-i',path.join(work,'in.'+type),'-ac','1','-ar','12000','-f','f32le','-'],{encoding:'buffer'});
  samples=new Float32Array(stdout.buffer.slice(stdout.byteOffset,stdout.byteOffset+(stdout.length&~3)));
 }finally{await fs.rm(work,{recursive:true,force:true});}
 const levels=new Array(96).fill(0);
 samples.forEach((v,i)=>{const at=Math.floor(i*96/samples.length);levels[at]=Math.max(levels[at],Math.abs(v));});
 const peak=Math.max(.001,...levels);
 return {name:spoken(name),sound:await put(file.data,type),seconds:Math.round(samples.length/120)/100,levels:levels.map(v=>Math.round(v/peak*100))};
}
const items=[];
async function add(item){
 if(items.some(i=>i.id===item.id))throw Error(`Two items are called ${item.id}. Rename one.`);
 items.push(item);console.log(`${item.kind.padEnd(12)}${item.name} ${item.version}`);
}
for(const e of (await fs.readdir(from,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:1)){
 const root=path.join(from,e.name);
 if(!e.isDirectory()||!await fs.access(path.join(root,'collection.json')).then(()=>true,()=>false))continue;
 const failed=(await checkStyles(root)).filter(r=>!r.ok);
 if(failed.length)throw Error(failed.map(describeCheck).join('\n'));
 const all=await files(root),index=JSON.parse(all.find(f=>f.path==='collection.json').data.toString());
 const need=name=>{const f=all.find(f=>f.path===name);if(!f)throw Error(`${index.name}: ${name} is missing`);return f;},json=name=>JSON.parse(need(name).data.toString());
 if(!index.version||!index.provenance?.author||!index.provenance?.license)throw Error(`${index.name}: add a version, an author and a licence to collection.json`);
 const common={author:index.provenance.author,license:index.provenance.license,...(index.app?{app:index.app}:{})};
 const row=index.items.find(i=>i.kind==='style');
 if(row){
  const style=json(row.manifest),entry=json(index.items.find(i=>i.id===style.entryInstruction).manifest);
  if(row.id!==index.id)throw Error(`${index.name}: the style and its collection need the same id`);
  if(!style.category)throw Error(`${index.name}: add a category to ${row.manifest}`);
  const scenes=[],sounds=[],home=path.posix.dirname(row.manifest);
  for(const id of style.graphics??[]){
   const g=index.items.find(i=>i.id===id);
   if(!g?.poster)throw Error(`${index.name}: add a poster to the scene ${id}`);
   scenes.push({name:json(g.manifest).name,cover:await put(need(g.poster).data,'jpg')});
  }
  const listed=(json(path.posix.join(home,style.sounds)).library?.files??[]).sort((a,b)=>(b.group==='music')-(a.group==='music'));
  for(const s of listed)sounds.push(await sound(need(path.posix.join(home,path.posix.dirname(style.sounds),s.path)),path.basename(s.path)));
  await add({id:index.id,kind:'style',name:index.name,description:style.description||'',version:index.version,...common,category:style.category,tags:style.tags??[],
   aspect:style.width===style.height?'square':style.height>style.width?'portrait':'landscape',cover:await put(need(row.poster).data,'jpg'),film:await film(need(path.posix.join(home,style.preview)).data),
   inputs:entry.requirements.map(r=>({label:r.label,required:!!r.required})),scenes,sounds,pack:await put(encodeCommunityArchive(all),'namicutpack')});
  continue;
 }
 for(const part of index.items){
  const m=json(part.manifest),home=path.posix.dirname(part.manifest),at=p=>path.posix.join(home,p),own=[part.manifest];
  if(part.poster)own.push(part.poster);
  if(part.kind==='graphic')own.push(...m.files.map(f=>at(f.path)));
  else if(part.kind==='material')own.push(at(m.file));
  else if(part.kind==='instruction')own.push(at(m.entry),...(m.materials??[]).map(f=>at(f.path)));
  else throw Error(`${index.name}: ${part.id} cannot be shared on its own`);
  own.forEach(need);
  // Fonts and icons keep their licences.
  const pack=all.filter(f=>own.includes(f.path)||/(licen[cs]e|OFL)[^/]*\.txt$/i.test(f.path)&&(!f.path.includes('/')||own.some(p=>path.posix.dirname(p)===path.posix.dirname(f.path))));
  pack.push({path:'collection.json',data:Buffer.from(JSON.stringify({schema:'namicut.collection/1',id:part.id,name:m.name,version:part.version,description:m.description||'',provenance:index.provenance,items:[part]}))});
  pack.sort((a,b)=>a.path<b.path?-1:1);
  const tags=m.tags??[],kind=part.kind==='graphic'?tags.includes('transition')?'transition':'graphic':part.kind==='instruction'?'instruction':m.role==='music'?'music':'audio';
  if(part.kind==='graphic'&&!part.poster)throw Error(`${index.name}: add a poster to ${part.id}`);
  await add({id:part.id,kind,name:m.name,description:m.description||'',version:part.version,...common,tags,
   ...(part.kind==='graphic'?{cover:await put(need(part.poster).data,'jpg'),aspect:m.width===m.height?'square':m.height>m.width?'portrait':'landscape'}:{}),
   ...(part.kind==='material'?{sounds:[await sound(need(at(m.file)),m.name)]}:{}),pack:await put(encodeCommunityArchive(pack),'namicutpack')});
 }
}
const shelf={schema:'namicut.shelf/1',items};
if(readShelf(JSON.parse(JSON.stringify(shelf)),'999.0.0').length!==items.length)throw Error('The list has an item the app would refuse');
if(current){
 const before=new Map(JSON.parse(await fs.readFile(current,'utf8')).items.map(i=>[i.id,i]));
 for(const i of items){const old=before.get(i.id);if(old?.version===i.version&&old.pack!==i.pack)throw Error(`${i.name} changed. Raise its version, so people get the update.`);}
 for(const id of before.keys())if(!items.some(i=>i.id===id))console.log(`Leaves the community: ${id}`);
}
for(const old of await fs.readdir(folder))if(!written.has(old))await fs.rm(path.join(folder,old));
await fs.writeFile(path.join(out,'catalogue.json'),JSON.stringify(shelf)+'\n');
console.log(`${items.length} items, ${written.size} files`);

// Prepare the community shelf: node scripts/build-shelf.mjs <packs-folder> <output-folder> [current catalogue.json]
// Nothing is uploaded. Every file is named after its own contents, so a published file never changes.
// Folders with a style become one item. Any other folder becomes one item per entry in its collection.json.
// Needs ffmpeg, for small preview films and the shape of each sound.
// Every scene, graphic and transition also gets a short film, made by scripts/shelf-films.cjs in a hidden window.
// A film made beforehand wins: put it at <folder>/check/films/<scene>.mp4 (or .webm for a graphic).
// A style can set what sits behind each scene in its films: <folder>/check/films.json,
// {"<scene>": {"stage": "#f6f5f0" or "img:art/room.jpg", "over": "art/frame.png"}}, paths inside check/.
// Films are kept in <output>/.films by their contents, so a rerun only makes what changed.
import {build} from 'esbuild';
import {promises as fs,readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import path from 'node:path';
const [from,out,current]=process.argv.slice(2);
if(!from||!out)throw Error('Usage: node scripts/build-shelf.mjs <packs-folder> <output-folder> [current catalogue.json]');
for(const name of ['motion/community','motion/style-check','motion/shelf','motion/instructions-text','project-core/store'])await build({entryPoints:[`packages/${name}.ts`],bundle:true,platform:'node',format:'esm',packages:'external',outfile:`dist/shelf-${path.basename(name)}.mjs`,logLevel:'error'});
const {encodeCommunityArchive}=await import('../dist/shelf-community.mjs'),{checkStyles,describeCheck}=await import('../dist/shelf-style-check.mjs'),{newer,readShelf,shelfFile,shelfLimits}=await import('../dist/shelf-shelf.mjs'),{joinInstructions}=await import('../dist/shelf-instructions-text.mjs'),{confined}=await import('../dist/shelf-store.mjs');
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
// Scene and graphic films. Jobs are collected first, then made together, at most three at a time.
// Raise FILMS when shelf-films.cjs draws differently, so every film is made again.
const FILMS='namicut.shelf-films/1',renderer=path.resolve('scripts/shelf-films.cjs'),later=[];
/** A file in the pack's own check/ folder. A path or a link that leads anywhere else stops the build. */
async function inCheck(root,file){
 const check=await confined(root,path.join(root,'check')).catch(()=>null),found=check&&await confined(check,path.join(check,file)).catch(()=>null);
 if(!found||!existsSync(found))throw Error(`${path.basename(root)}: ${file} is not a file in check/`);
 return found;
}
async function sceneFilm(target,{root,all,manifest,id,width,height,size,seconds,alpha,stage,over}){
 const home=path.posix.dirname(manifest),m=JSON.parse(all.find(f=>f.path===manifest).data),type=alpha?'webm':'mp4';
 const made=path.join('films',`${id}.${type}`);
 if(existsSync(path.join(root,'check',made))){later.push({target,kept:await inCheck(root,made),type});return;}
 const own=[m.entry,...(m.files??[]).map(f=>f.path)].map(f=>path.posix.join(home,f)),art=await Promise.all([stage?.startsWith('img:')&&stage.slice(4),over].filter(Boolean).map(f=>inCheck(root,f)));
 const key=createHash('sha256').update(FILMS).update(JSON.stringify({width,height,size,seconds,alpha,stage,over}));
 for(const f of [...new Set(own)].sort()){const d=all.find(x=>x.path===f)?.data;if(!d)throw Error(`${manifest}: ${f} is missing`);key.update(f).update(d);}
 for(const f of art)key.update(readFileSync(f));
 const job={page:path.join(root,home,m.entry),files:own.map(f=>path.join(root,f)),width,height,size,seconds,alpha,...(stage?{stage:stage.startsWith('img:')?'img:'+art[0]:stage}:{}),...(over?{over:art.at(-1)}:{})};
 later.push({target,name:manifest,kept:path.join(films,key.digest('hex')+'.'+type),job,type});
}
async function makeFilms(){
 const todo=[...new Map(later.filter(l=>l.job).map(l=>[l.kept,l])).values()].filter(l=>!existsSync(l.kept));
 if(todo.length){
  console.log(`Making ${todo.length} films...`);
  const list=path.join(films,'jobs.json');
  await fs.writeFile(list,JSON.stringify(todo.map(l=>({...l.job,out:l.kept}))));
  const electron=createRequire(import.meta.url)('electron');
  const names=new Map(todo.map(l=>[l.kept,l.name]));
  const code=await new Promise(done=>{
   const p=spawn('nice',['-n','10',electron,renderer,list],{stdio:['ignore','pipe','inherit']});let rest='';
   p.stdout.on('data',d=>{const lines=(rest+d).split('\n');rest=lines.pop();for(const line of lines)console.log(line.replace(/^(made|failed) (\S+?)(:? |:?$)/,(_,w,f,c)=>`${w} ${names.get(f)??f}${c}`));});
   p.on('close',done);
  });
  await fs.rm(list,{force:true});
  if(code!==0)throw Error('Some films could not be made. See the lines above.');
 }
 for(const l of later){
  const bytes=l.bytes??await fs.readFile(l.kept);
  l.target.film=await put(bytes,l.type);
 }
}
const existsSync=f=>{try{return statSync(f).isFile();}catch{return false;}};
/** The colour behind a see-through film: the corner of its cover. */
async function tile(cover){
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'shelf-'));
 try{
  await fs.writeFile(path.join(work,'c.jpg'),cover);
  const {stdout}=await ffmpeg(['-i',path.join(work,'c.jpg'),'-vf','crop=2:2:4:4,scale=1:1,format=rgb24','-f','rawvideo','-'],{encoding:'buffer'});
  return '#'+[...stdout.subarray(0,3)].map(n=>n.toString(16).padStart(2,'0')).join('');
 }finally{await fs.rm(work,{recursive:true,force:true});}
}
const frontless=t=>t.replace(/\r\n/g,'\n').replace(/^---\n[\s\S]*?\n---\s*/,'').trim();
const capital=t=>t?t[0].toUpperCase()+t.slice(1):t;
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
  const scenes=[],sounds=[],home=path.posix.dirname(row.manifest),stages=await fs.readFile(path.join(root,'check','films.json'),'utf8').then(JSON.parse,()=>({}));
  const portrait=style.height>style.width;
  for(const id of style.graphics??[]){
   const g=index.items.find(i=>i.id===id);
   if(!g?.poster)throw Error(`${index.name}: add a poster to the scene ${id}`);
   const m=json(g.manifest),scene={name:m.name,cover:await put(need(g.poster).data,'jpg'),...(m.description?.trim()?{note:m.description.trim()}:{})};
   await sceneFilm(scene,{root,all,manifest:g.manifest,id,width:m.width||style.width,height:m.height||style.height,size:portrait?360:640,seconds:Math.min(8,(m.duration||4e6)/1e6),alpha:false,stage:stages[id]?.stage,over:stages[id]?.over});
   scenes.push(scene);
  }
  const mix=json(path.posix.join(home,style.sounds)),listed=(mix.library?.files??[]).sort((a,b)=>(b.group==='music')-(a.group==='music'));
  for(const s of listed){
   const one=await sound(need(path.posix.join(home,path.posix.dirname(style.sounds),s.path)),path.basename(s.path)),moment=mix.moments?.[path.basename(s.path).replace(/\.[^.]+$/,'')];
   if(s.group==='music')Object.assign(one,{note:'The song',music:true});else if(moment?.trim())one.note=capital(moment.trim());
   sounds.push(one);
  }
  const look=need(path.posix.join(home,style.guide)).data.toString(),steps=need(path.posix.join(path.posix.dirname(index.items.find(i=>i.id===style.entryInstruction).manifest),entry.entry)).data.toString();
  await add({id:index.id,kind:'style',name:index.name,description:style.description||'',version:index.version,...common,category:style.category,tags:style.tags??[],
   aspect:style.width===style.height?'square':style.height>style.width?'portrait':'landscape',cover:await put(need(row.poster).data,'jpg'),film:await film(need(path.posix.join(home,style.preview)).data),
   inputs:entry.requirements.map(r=>({label:r.label,required:!!r.required})),scenes,sounds,text:joinInstructions(look,steps,mix.mix),pack:await put(encodeCommunityArchive(all),'namicutpack')});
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
  const words=part.kind==='graphic'?m.guide:part.kind==='instruction'?frontless(need(at(m.entry)).data.toString()):undefined;
  const item={id:part.id,kind,name:m.name,description:m.description||'',version:part.version,...common,tags,...(words?.trim()?{text:words.trim()}:{}),
   ...(part.kind==='graphic'?{cover:await put(need(part.poster).data,'jpg'),tile:await tile(need(part.poster).data),aspect:m.width===m.height?'square':m.height>m.width?'portrait':'landscape'}:{}),
   ...(part.kind==='material'?{sounds:[await sound(need(at(m.file)),m.name)]}:{}),pack:await put(encodeCommunityArchive(pack),'namicutpack')};
  if(part.kind==='graphic')await sceneFilm(item,{root,all,manifest:part.manifest,id:part.id,width:m.width,height:m.height,size:m.width>=m.height?640:360,seconds:Math.min(8,(m.duration||4e6)/1e6),alpha:true});
  await add(item);
 }
}
await makeFilms();
const shelf={schema:'namicut.shelf/1',items};
if(readShelf(JSON.parse(JSON.stringify(shelf)),'999.0.0').length!==items.length)throw Error('The list has an item the app would refuse');
if(current){
 const before=new Map(JSON.parse(await fs.readFile(current,'utf8')).items.map(i=>[i.id,i]));
 for(const i of items){const old=before.get(i.id);if(old?.version===i.version&&old.pack!==i.pack)throw Error(`${i.name} changed. Raise its version, so people get the update.`);if(old&&newer(old.version,i.version))throw Error(`${i.name} went back from ${old.version} to ${i.version}. People would not get it.`);}
 for(const id of before.keys())if(!items.some(i=>i.id===id))console.log(`Leaves the community: ${id}`);
}
const catalogue=JSON.stringify(shelf)+'\n';
if(catalogue.length>2*1024**2)throw Error('catalogue.json is over 2 MB. Shorten the instructions or split the shelf.');
await fs.writeFile(path.join(out,'catalogue.json'),catalogue);
// Last of all, clear older files of this tool. They are named after their contents. Anything else stays.
for(const old of await fs.readdir(folder))if(!written.has(old)&&shelfFile.test(old))await fs.rm(path.join(folder,old));
console.log(`${items.length} items, ${written.size} files`);

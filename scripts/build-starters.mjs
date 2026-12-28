// Pack starter folders for on-demand download: node scripts/build-starters.mjs <packs-folder> <output-folder> [https://base-url/]
// Nothing is uploaded. Without a base URL the catalogue points at the files next to it, for local previews.
import {build} from 'esbuild';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
const [from,out,base='']=process.argv.slice(2);
if(!from||!out||base&&!/^https:\/\/.+\/$/.test(base))throw Error('Usage: node scripts/build-starters.mjs <packs-folder> <output-folder> [https://base-url/]');
for(const name of ['community','style-check'])await build({entryPoints:[`packages/motion/${name}.ts`],bundle:true,platform:'node',format:'esm',packages:'external',outfile:`dist/starters-${name}.mjs`,logLevel:'error'});
const {encodeCommunityArchive}=await import('../dist/starters-community.mjs'),{checkStyles,describeCheck}=await import('../dist/starters-style-check.mjs');
await fs.mkdir(out,{recursive:true});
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
const entries=[];
for(const e of (await fs.readdir(from,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:1)){
 const root=path.join(from,e.name);
 if(!e.isDirectory()||!await fs.access(path.join(root,'collection.json')).then(()=>true,()=>false))continue;
 const failed=(await checkStyles(root)).filter(r=>!r.ok);
 if(failed.length)throw Error(failed.map(describeCheck).join('\n'));
 const pack=await files(root),json=name=>JSON.parse(pack.find(f=>f.path===name).data.toString());
 const index=json('collection.json'),row=index.items.find(i=>i.kind==='style'),style=row&&json(row.manifest);
 if(!index.version||!index.provenance?.author)throw Error(`${index.name}: add a version and an author to collection.json`);
 if(style&&!style.category)throw Error(`${index.name}: add a category to ${row.manifest}`);
 const entry=style&&json(index.items.find(i=>i.id===style.entryInstruction).manifest);
 const bytes=encodeCommunityArchive(pack),file=`${index.id}-${index.version}.namicutpack`;
 await fs.writeFile(path.join(out,file),bytes);
 const art=pack.find(f=>f.path===(row?.poster||'cover.jpg')),cover=art&&`${index.id}.jpg`;
 if(art)await fs.writeFile(path.join(out,cover),art.data);
 entries.push({id:index.id,name:index.name,description:style?.description||index.description||'',author:index.provenance?.author||'',version:index.version,license:index.provenance?.license||'',source:'NamiCut starter',artifact:base+file,bundled:!base,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,starter:true,cover,
  ...(style?{category:style.category,portrait:style.height>style.width,inputs:entry.requirements.map(r=>({label:r.label,required:r.required}))}:{}),
  files:pack.map(f=>({path:f.path,bytes:f.data.length})),requirements:[],compatibility:style?'Complete style':'Assets'});
 console.log(`${index.name} ${index.version} ${(bytes.length/1e6).toFixed(1)} MB`);
}
await fs.writeFile(path.join(out,'catalogue.json'),JSON.stringify(entries,null,1)+'\n');

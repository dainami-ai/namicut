import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { confined, publishNewDirectory } from "../project-core/store";
import { privatePackDirectory, libraryResolver } from "./catalogue";
import { readLibraryStyle } from "./library-items";

// Copy the verified dependency list, never a connected directory or a project.
export async function copyStyle(workspace:string, id:string, expectedDigest:string, name:string) {
  if (typeof name!=="string" || !name.trim() || name.length>100) throw new Error("Choose a name up to 100 characters.");
  const original=await readLibraryStyle(workspace,id);
  if (original.digest!==expectedDigest) throw new Error("Style changed. Reopen it before making a copy.");
  const resolve=await libraryResolver(workspace,id);
  const {item,root,collectionPath}=await resolve(id);
  // Store paths relative to the original collection so repeated copies stay portable.
  const local=(file:string)=>path.posix.relative(collectionPath||".",file);
  const members=original.pack?.members||[];
  if (!item.version || !item.path.endsWith(".json") || members.some(m=>m.kind==="scene" || !m.id.startsWith(item.collectionId+":")))
    throw new Error("Only self-contained style packs can be copied.");
  const directory=await privatePackDirectory(workspace,true);
  const entries=[item,...await Promise.all(members.map(async m=>(await resolve(m.id)).item))];
  const key="copy-"+randomUUID(), stage=await fs.mkdtemp(path.join(directory,".namicut-copy-"));
  const index={schema:"namicut.collection/1",id:key,name:name.trim(),provenance:item.provenance,
    items:entries.map(i=>({id:i.itemId,kind:i.kind,manifest:local(i.path),version:i.version,poster:i.posterPath?path.posix.basename(i.posterPath):undefined}))};
  const written=new Map<string,string>();
  async function write(file:string,data:Buffer){
    if (!file || file.split("/").some(s=>!s||s==="."||s==="..") || /[\\:\x00-\x1f]/.test(file)) throw new Error("Invalid pack path.");
    const target=path.join(stage,file);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.writeFile(target,data,{flag:"wx"});
  }
  try {
    for(const f of original.files){
      const file=f.role==="pack"?f.path.slice("pack-items/".length):f.path;
      if (written.get(file)===f.hash) continue;
      const bytes=await fs.readFile(f.source);
      if(createHash("sha256").update(bytes).digest("hex")!==f.hash) throw new Error("Style changed. Retry.");
      written.set(file,f.hash);
      if(file!==item.path){await write(local(file),bytes);continue;}
      const manifest=JSON.parse(bytes.toString());
      // All members were checked above. Explicit same-collection IDs become short IDs.
      const short=(ref:string)=>ref.split(":").at(-1);
      for(const key of ["graphics","instructions","scenes"]){
        if(!manifest[key]?.length)continue;
        if(!original.pack)throw new Error("This style needs a starting skill before it can be copied.");
        manifest[key]=manifest[key].map(short);
      }
      if(manifest.entryInstruction)manifest.entryInstruction=short(manifest.entryInstruction);
      manifest.name=index.name;
      if (!item.previewPath) delete manifest.preview;
      await write(local(file),Buffer.from(JSON.stringify(manifest,null,2)));
    }
    let posterBytes=0;
    const posters=new Set<string>();
    for(const entry of entries){
      if(!entry.posterPath)continue;
      // A copy keeps its covers beside the index, also when the original keeps each version in a folder.
      const file=entry.posterPath,cover=path.posix.basename(file);
      if(posters.has(cover) || (local(file)===cover && written.has(file)))continue;
      const src=await confined(root.path,path.join(root.path,entry.posterPath));
      const stat=await fs.stat(src);
      if(!stat.isFile() || stat.size>8_000_000 || (posterBytes+=stat.size)>32_000_000)
        throw new Error("Style covers exceed the copy limit.");
      await write(cover,await fs.readFile(src));
      posters.add(cover);
    }
    if(item.previewPath && !written.has(item.previewPath)){
      const preview=await confined(root.path,path.join(root.path,item.previewPath));
      const stat=await fs.stat(preview);
      if(!stat.isFile()||stat.size>24_000_000)throw new Error("Style sample exceeds the 24 MB limit.");
      await write(local(item.previewPath),await fs.readFile(preview));
    }
    await write("collection.json",Buffer.from(JSON.stringify(index,null,2)));
    await publishNewDirectory(stage,path.join(directory,key));
    return "private:"+key+":"+item.itemId;
  }finally{await fs.rm(stage,{recursive:true,force:true});}
}

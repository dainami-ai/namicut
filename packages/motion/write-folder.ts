import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import { samePath } from "../project-core/files";
import { connectRoot, libraryRoots } from "./catalogue";
const hash=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const configFile=(w:string)=>path.join(w,".nami-editor/workspace.json");
async function indexAt(folder:string) {
  const file=path.join(folder,"collection.json");
  try {const resolved=await confined(folder,file);if((await fs.stat(resolved)).size>4_000_000)throw new Error("Collection index exceeds 4 MB");const bytes=await fs.readFile(resolved);const index=JSON.parse(bytes.toString());if(index.schema!=="namicut.collection/1"||!Array.isArray(index.items))throw new Error("Unsupported destination collection");return {index,digest:hash(bytes)};}
  catch(e:any){if(e.code==="ENOENT")return {index:null,digest:null};throw e;}
}
/** Called only by the UI after the user chooses a save destination. Read grants do not confer write access. */
export async function grantInstructionDestination(workspace:string,folder:string) {
  const root=await connectRoot(workspace,folder);
  const file=await confined(workspace,configFile(workspace)),config=JSON.parse(await fs.readFile(file,"utf8"));
  config.libraryWriteRoots=[...new Set([...(config.libraryWriteRoots||[]),root.id])];await atomic(file,config);
  return {...root,...await indexAt(root.path)};
}
export async function libraryDestination(workspace:string,id:string) {
  const config=JSON.parse(await fs.readFile(await confined(workspace,configFile(workspace)),"utf8"));
  const root=(await libraryRoots(workspace)).find(r=>r.id===id&&!r.hidden);
  if(!root||!config.libraryWriteRoots?.includes(id))throw new Error("Choose a writable library folder in NamiCut first");
  if(!samePath(await fs.realpath(root.path),root.path))throw new Error("Save folder moved. Choose it again.");
  return root;
}

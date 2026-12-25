import path from "node:path";
import { constants, promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { atomic, confined, type ProjectStore } from "./store";

type Note = { summary:string; done:string; next:string };
type Update = Note & { version:number; revision:number; requestId:string };
type Saved = Note & { version:number; revision:number; projectId:string; author:string; updated:string; receipt:string; signature:string };
function content(input:Note) {
  const {summary,done,next}=input;
  if([summary,done,next].some(t=>typeof t!=="string" || t.length>2000))throw Error("Use up to 2,000 characters per field.");
  return {summary,done,next};
}
const hash=(data:unknown)=>createHash("sha256").update(JSON.stringify(data)).digest("hex");

async function read(file:string,id:string):Promise<Saved|null> {
  try {
    const stat=await fs.lstat(file);
    if(!stat.isFile() || stat.nlink!==1 || stat.size>50000)throw Error();
    const f=await fs.open(file,constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const saved=JSON.parse(await f.readFile("utf8"));
      if(saved?.projectId!==id)return null;
      content(saved);
      if(!Number.isSafeInteger(saved.version) || saved.version<1 || !Number.isSafeInteger(saved.revision) ||
        typeof saved.author!=="string" || typeof saved.updated!=="string")throw Error();
      return saved;
    } finally {await f.close();}
  } catch(e:any) {
    if(e.code==="ENOENT")return null;
    throw Error("The handoff is unreadable. The timeline is unchanged.");
  }
}

// This note has its own version and never enters timeline history. The same
// session lock serializes notes with timeline commits, including desktop writes.
export function handoff(view:ProjectStore, check:()=>void, update?:Update, author="You", actor="owner") {
  return view.exclusive(async()=>{
    check();
    const project=view.project;
    if(!project)throw Error("Open a video first.");
    const {id,revision}=project;
    const file=path.join(await confined(view.root,view.directory),"handoff.json");
    let saved=await read(file,id);
    check();
    if(update) {
      if(typeof update.requestId!=="string" || !update.requestId.trim() || update.requestId.length>120)throw Error("Supply a request ID.");
      const note=content(update);
      const receipt=hash([actor,update.requestId]), signature=hash([update.version,update.revision,note]);
      if(saved?.receipt===receipt) {
        if(saved.signature!==signature)throw Error("Use a new request ID for a different note.");
      } else {
        if(update.version!==(saved?.version??0) || update.revision!==revision)throw Error("The note or timeline changed. Reload before saving.");
        saved={...note,projectId:id,version:update.version+1,revision,updated:new Date().toISOString(),author,receipt,signature};
        await atomic(file,saved,check);
      }
    }
    check();
    return {revision,version:saved?.version??0,stale:!!saved && saved.revision!==revision,
      note:saved ? {...content(saved),author:saved.author,revision:saved.revision,updated:saved.updated} : null};
  });
}

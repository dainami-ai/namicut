import { promises as fs } from "node:fs";
import path from "node:path";
import { moveFile } from "./files";
import { confined, publishNewDirectory } from "./store";

export const managedParents = ["NamiCut Projects", "Nami Editor Projects"];
export function managed(root:string, dir:string) {
  return managedParents.some(base => path.dirname(dir) === path.join(root,base));
}

// Leave room for the collision suffix and for files below the project on Windows.
export function folderLabel(name:string) {
  let value = Array.from(name.normalize("NFC").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "-"))
    .slice(0,80).join("").replace(/[. ]+$/, "") || "Untitled video";
  while (Buffer.byteLength(value)>220) value=Array.from(value).slice(0,-1).join("");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(value)) value="_"+value;
  return value.replace(/[. ]+$/, "");
}

export async function reserveFolder(root:string, name:string, from?:string) {
  const parent=from ? path.dirname(from) : path.join(root, managedParents[0]);
  if (await confined(root,parent)!==parent) throw Error("Check the projects folder.");
  const label=folderLabel(name);
  for(let n=1;n<=10000;n++){
    const dir=path.join(parent,n===1?label:label+" ("+n+")");
    if(dir===from)return dir;
    try {
      if (!from) await fs.mkdir(dir);
      else {
        // A case-only rename on a case-insensitive volume already names the same directory.
        const old=await fs.lstat(from);
        const occupied=await fs.lstat(dir).catch(e=>{if(e.code!=="ENOENT")throw e;});
        if (occupied) {
          if (!old.ino || occupied.ino!==old.ino || occupied.dev!==old.dev ||
              from.normalize().toLowerCase()!==dir.normalize().toLowerCase()) continue;
          await moveFile(from,dir);
        } else await publishNewDirectory(from,dir);
      }
      return dir;
    } catch(e:any) {
      if(!["EEXIST","ENOTEMPTY"].includes(e.code)) throw e;
    }
  }
  throw Error("Choose a different project name.");
}

// The retry receipt names the project ID, even when the first save used a numbered folder.
export async function pendingFolder(root:string,id:string) {
  const parent=path.join(root,managedParents[0]);
  await confined(root,parent);
  for(const entry of await fs.readdir(parent,{withFileTypes:true})){
    if(!entry.isDirectory()) continue;
    const dir=path.join(parent,entry.name);
    try { await fs.lstat(path.join(dir,".pending-"+id)); return dir; }
    catch(e:any){ if(e.code!=="ENOENT")throw e; }
  }
}

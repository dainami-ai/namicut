import { createHash } from "node:crypto";
import { requestIdentity } from "./agent-discovery";
import { projectRole, type ToolAccess } from "../../packages/mcp/roles";
import { ToolFailure } from "../../packages/mcp/failures";
import { readCatalog, saveCatalog, updateCatalog, type Catalog } from "../../packages/project-core/catalog";
import type { ProjectStore } from "../../packages/project-core/store";

type Row = { id:string; name:string; updatedAt:string; stage:string; unavailable?:string };
type Action =
  | {type:"create"; name:string; ref?:string; parentId:string|null}
  | {type:"rename"; id:string; name:string}
  | {type:"move"; id:string; parentId:string|null}
  | {type:"remove"; id:string}
  | {type:"moveProjects"; ids:string[]; parentId:string|null};
type Request = { version:string; requestId:string; preview?:boolean; actions:Action[] };
const hash = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const denied = ():never => { throw new ToolFailure("denied","Choose an editable project and an available Home folder."); };
const invalid = (message:string):never => { throw new ToolFailure("invalid_input",message); };

export function homeIndex(c:Catalog, rows:Row[], access:ToolAccess) {
  const all = access.projects === "workspace" && access.role === "full";
  const folders = new Map(c.folders.map(f=>[f.id,f]));
  const visible = new Set<string>(), protectedFolders = new Set<string>();
  const editable = new Set<string>();
  function trail(id:string|null) {
    const path = new Set<string>();
    while (id && folders.has(id) && !path.has(id)) {
      path.add(id);
      id = folders.get(id)!.parentId;
    }
    return [...path].reverse();
  }
  const pathOf = (ids:string[]) => ids.map(id=>folders.get(id)!.name).join(" / ");
  const projects = rows.flatMap(r=>{
    const role = projectRole(access,r.id);
    if (!role) return [];
    if (role === "full" && !r.unavailable && r.stage !== "Archived") editable.add(r.id);
    const path = trail(c.projects[r.id]);
    path.forEach(id=>visible.add(id));
    return [{id:r.id,name:r.name,role,stage:r.stage,archived:r.stage==="Archived",updatedAt:r.updatedAt,
      folderId:path.at(-1)??null,folderPath:pathOf(path)}];
  });
  for (const [id,parent] of Object.entries(c.projects)) {
    if (projectRole(access,id)!=="full") trail(parent).forEach(f=>protectedFolders.add(f));
  }
  if (all) for (const f of folders.keys()) if (!protectedFolders.has(f)) visible.add(f);
  // A visible ancestor may also contain private projects. Never move that subtree.
  const tree = c.folders.filter(f=>visible.has(f.id)).map(f=>({
    id:f.id,name:f.name,parentId:visible.has(f.parentId!)?f.parentId:null,path:pathOf(trail(f.id)),
  }));
  const version = hash([tree,projects.map(p=>[p.id,p.name,p.folderId,p.role,p.stage]).sort(),c.generation]);
  return {
    visible, editable, protectedFolders, all,
    listing:{version,folders:tree,actions:[...(all?["create","rename","move","remove"]:[]),...(editable.size?["moveProjects"]:[])]},
    projects(query:{folderId?:string|null; descendants?:boolean; name?:string; stage?:string}) {
      const match = query.name?.trim().toLocaleLowerCase();
      return projects.filter(p=>(!match||p.name.toLocaleLowerCase().includes(match))&&(!query.stage||p.stage===query.stage)&&
        (query.folderId===undefined || p.folderId===query.folderId ||
          query.descendants && (query.folderId===null || trail(p.folderId).includes(query.folderId))));
    },
  };
}

export function planHome(c:Catalog, rows:Row[], access:ToolAccess, owner:string, request:Request) {
  const index = homeIndex(c,rows,access);
  if (!index.all && !index.editable.size) denied();
  const key = hash([owner,request.requestId]);
  const {signature}=requestIdentity([owner],"","editor_organize",{version:request.version,actions:request.actions});
  const prior = c.requests?.find(r=>r.key===key);
  if (prior && prior.signature!==signature) throw new ToolFailure("request_conflict","Choose a new requestId for a different change.");
  if (prior) return { catalog:c, result:{replayed:true,version:index.listing.version,created:prior.created.filter(id=>index.visible.has(id))} };
  if (request.version!==index.listing.version) throw new ToolFailure("changed","Home changed. Read editor_folders again.");
  const refs = new Map<string,string>(), created:string[]=[];
  const resolve = (id:string) => {
    const actual=refs.get(id)??id;
    if (!index.visible.has(actual)) denied();
    return actual;
  };
  // Project moves have already been checked against the visible destinations and editable IDs.
  const ids=[...index.editable];
  let next=structuredClone(c);
  const changes = request.actions.map(a=>{
    const parentId = "parentId" in a && a.parentId!==null ? resolve(a.parentId) : null;
    if (a.type==="moveProjects") {
      for (const id of a.ids) {
        if (!index.editable.has(id)) denied();
        if ((next.projects[id]??null)!==parentId) next.projects[id]=parentId;
      }
      return {...a,parentId};
    }
    if (!index.all) denied();
    if ("name" in a && (!a.name.trim() || a.name.length>120)) invalid("Enter a folder name of up to 120 characters.");
    if (a.type==="create") {
      if (a.ref && (refs.has(a.ref)||index.visible.has(a.ref))) invalid("Choose a unique folder reference.");
      next=updateCatalog(next,{type:"folder",name:a.name,parentId},ids);
      const id=next.folders.at(-1)!.id;
      index.visible.add(id); created.push(id);
      if (a.ref) refs.set(a.ref,id);
      return {...a,id,parentId};
    }
    const id=resolve(a.id);
    if (index.protectedFolders.has(id)) denied();
    const folder=next.folders.find(f=>f.id===id)??denied();
    if (a.type==="remove") {
      next=updateCatalog(next,{type:"deleteFolder",id},ids);
      index.visible.delete(id);
    } else {
      try {
        next=updateCatalog(next,{type:"folder",id,name:a.type==="rename"?a.name:folder.name,
          parentId:a.type==="move"?parentId:folder.parentId},ids);
      } catch { return invalid("Check the folder name and destination. Folders cannot contain themselves."); }
    }
    return {...a,id,...(a.type==="move"?{parentId}:{})};
  });
  const changed=hash(c)!==hash(next);
  if (changed && !request.preview) {
    next.generation=(c.generation??0)+1;
    next.requests=[...(c.requests??[]).slice(-99),{key,signature,created}];
  }
  const version=request.preview?request.version:homeIndex(next,rows,access).listing.version;
  return {catalog:changed&&!request.preview?next:c,result:{version,changed,preview:!!request.preview,created,changes}};
}

export function organizeHome(store:ProjectStore, access:ToolAccess, owner:string, request:Request, check:()=>void, refresh:()=>void) {
  const root=store.root;
  return store.changeProjectList(root,async()=>{
    const [before,rows]=await Promise.all([readCatalog(root),store.list()]);
    check();
    const {catalog,result}=planHome(before,rows,access,owner,request);
    if (before!==catalog) {
      await saveCatalog(root,catalog,check);
      refresh();
    }
    check();
    return result;
  });
}

export async function checkDestination(store:ProjectStore, access:ToolAccess, id:string) {
  if (!homeIndex(await readCatalog(store.root),await store.list(),access).visible.has(id)) denied();
}

export async function placeCreated(store:ProjectStore, access:()=>ToolAccess, id:string, folderId:string, check:()=>void, refresh:()=>void) {
  const root=store.root;
  return store.changeProjectList(root,async()=>{
    const c=await readCatalog(root);
    if (Object.hasOwn(c.projects,id)) return c.projects[id];
    const rows=await store.list();
    const index=homeIndex(c,rows,access());
    if (!index.visible.has(folderId)||!index.editable.has(id)) denied();
    const next=updateCatalog(c,{type:"moveProject",id,parentId:folderId},[id]);
    next.generation=(c.generation??0)+1;
    await saveCatalog(root,next,check);
    refresh();
    return folderId;
  });
}

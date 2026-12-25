import React, { useEffect, useRef, useState } from "react";
import { projectRole, type AgentRole } from "../../../packages/mcp/roles";
import { AgentLogo, roleLabels, useConnections, type Permission } from "./agents-ui";
import { setupReference } from "../agent-formats";
import { ActionIcon } from "./project-menu";
import "./project-sharing.css";

export function ProjectSharing({ workspace, project, enabled, close, connect }: {
  workspace:string; project:{id:string;name:string;requests?:boolean}; enabled:boolean; close:()=>void; connect:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {permissions,refresh} = useConnections(true,workspace);
  const [tab,setTab]=useState<"Access"|"Requests"|"Handoff">(project.requests?"Requests":"Access");
  const [fallback,setFallback]=useState("");
  const requests=useRequests(workspace).filter(r=>r.projectId===project.id);
  const [choice,setChoice] = useState("");
  const [role,setRole] = useState<AgentRole>("viewer");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    const d=dialog.current!;
    d.showModal();
    return ()=>d.close();
  },[]);
  const rows=(permissions??[]).filter((r):r is Permission & Required<Pick<Permission,"role"|"projects">>=>!!r.role && !!r.projects);
  const label=(r:Permission)=>rows.filter(x=>x.name===r.name).length>1 ? r.name+" · "+(setupReference(r.slot,rows)||r.slot) : r.name;
  const current=rows.map(r=>({...r,access:projectRole(r,project.id),rule:r.rules?.find(x=>x.id===project.id)}));
  const unshared=current.filter(r=>!r.access);
  const target=unshared.find(r=>r.id===choice) ?? (!choice ? unshared[0] : undefined);
  const call=(action:string,data={})=>window.nami.call("agentPermissions",{action,workspace,projectId:project.id,...data});
  async function perform(task:()=>Promise<string>){
    setBusy(true); setNotice("");
    try { setNotice(await task());refresh(); }
    catch(e){setNotice(String(e).split("Error: ").pop() || "Refresh and try again.");}
    finally {setBusy(false);}
  }
  const change=(r:Permission,value:string)=>perform(async()=>{
    await call("share",{id:r.id,version:r.policyVersion??0,role:value});
    setChoice("");setRole("viewer");
    return value==="none" ? "Access removed" : "Access saved";
  });
  return <dialog ref={dialog} className="project-share" aria-labelledby="project-share-title" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><div><h2 id="project-share-title">Share this project</h2><small>{project.name}</small></div>
      <button aria-label="Close" onClick={close}><ActionIcon name="close" size={18}/></button></header>
    <nav>{(["Access","Requests","Handoff"] as const).map(v=><button key={v} aria-pressed={tab===v}
      onClick={()=>{setTab(v);setNotice("");}}>{v}{v==="Requests" && !!requests.length && " · "+requests.length}</button>)}</nav>
    {tab==="Handoff" ? <SharedNote call={call}/> : tab==="Requests" ?
      (requests.length ? requests.map(r=><Request key={r.receipt} row={r} disabled={busy} decide={role=>perform(async()=>{
        await call("decide",{receipt:r.receipt,role});return role==="decline"?"Request declined":"Access saved";
      })}/>) : <small>No pending requests</small>) : <>
    {!enabled || permissions===null ? <p>{!enabled?"Agent access is paused.":"Switch to per-app permissions to share one video."}</p> :
      !!unshared.length && <section><strong>Invite a connected agent</strong>
        <div className="share-line">{target && <AgentLogo name={target.name}/>}
          <select aria-label="Agent" value={target?.id??""} onChange={e=>setChoice(e.target.value)}>
            {!target && <option value="">Choose agent</option>}
            {unshared.map(r=><option key={r.id} value={r.id}>{label(r)}</option>)}</select>
          <select aria-label="Invite as" value={role} onChange={e=>setRole(e.target.value as AgentRole)}>
            <option value="viewer">Viewer</option><option value="full">Editor</option></select></div>
        <small>{role==="viewer"?"Can view this video and shared notes.":"Can edit, import and export this video."}
          {role==="full" && target && [target.folder && "Source folder",target.library && "Library",target.posting && "Publishing requests"].filter(Boolean).map(t=>" · "+t)}
          {target?.rule?.role==="none" && " This removes the exclusion."}</small>
        <button className="primary" disabled={busy||!target} onClick={()=>target && change(target,role)}>Share with {target?.name??"agent"}</button>
      </section>}
    <section><strong>Who has access</strong>
      <div className="share-line"><ActionIcon name="pencil" size={22}/><b>You</b><small>Owner</small></div>
      {current.filter(r=>r.access).map(r=><div key={r.id} className="share-line">
        <AgentLogo name={r.name}/><div><b>{label(r)}</b><small>{r.rule?.created?"Created this project":r.rule?"Shared directly":r.projects==="workspace"?"All projects":"Selected projects"}</small></div>
        <select disabled={busy||!enabled} aria-label={label(r)+" access"} value={r.access} onChange={e=>change(r,e.target.value)}>
          {(["viewer","editor","full"] as const).map(v=><option key={v} value={v}>{roleLabels[v]}</option>)}
          {r.rule && <option value="default">Default · {r.projects==="workspace"||r.projects.includes(project.id)?roleLabels[r.role]:"No access"}</option>}<option value="none">Remove access</option>
        </select>
      </div>)}
      <button className="share-add" onClick={connect}>{!enabled||permissions===null?"Agent connections":"+ Connect agent"}</button>
    </section>
    {enabled && permissions && <section className="share-link">
      <div className="share-line"><div><b>Project link</b><small>Access required · This computer</small></div>
        <button disabled={busy} onClick={()=>perform(async()=>{
          const text=await call("link");
          try {await window.nami.call("agentCopy",{workspace,text});setFallback("");return "Link copied";}
          catch {setFallback(text);return "Select the link and copy it manually.";}
        })}>Copy link</button></div>
      {fallback && <input value={fallback} aria-label="Project link" readOnly onFocus={e=>e.target.select()}/>}
      <details><summary>Link settings</summary><button disabled={busy} onClick={()=>perform(async()=>{
        await call("resetLink");setFallback("");return "Link disabled. Existing access stays the same.";
      })}>Disable previous link</button></details>
    </section>}
    </>}
    {notice && <small role="status">{notice}</small>}
  </dialog>;
}

type Pending={receipt:string;projectId:string;title:string;extras:string;code:string;expires:number;name:string;slot:string};
function useRequests(workspace:string) {
  const [rows,set]=useState<Pending[]>([]);
  useEffect(()=>{
    let sequence=0;
    const load=async()=>{
      const n=++sequence;
      const pending=await window.nami.call("agentPermissions",{action:"requests",workspace}).catch(()=>[]);
      if(sequence===n)set(pending);
    };
    void load();
    const off=window.nami.subscribe(e=>{if(e.type==="agentConnection")void load()});
    const timer=setInterval(load,30000);
    return ()=>{sequence++;off();clearInterval(timer)};
  },[workspace]);
  return rows;
}

export function RequestNotice({workspace,open}:{workspace:string;open:(v:{id:string;name:string;requests?:boolean})=>void}){
  const [row]=useRequests(workspace);
  const [hidden,setHidden]=useState("");
  if(!row || row.receipt===hidden)return null;
  return <div className="request-notice" role="status">
    <AgentLogo name={row.name}/><button onClick={()=>open({id:row.projectId,name:row.title,requests:true})}>Review {row.name} access</button>
    <button aria-label="Dismiss" onClick={()=>setHidden(row.receipt)}><ActionIcon name="close"/></button>
  </div>;
}

function Request({row,decide,disabled}:{row:Pending;decide:(role:string)=>void;disabled:boolean}) {
  const [role,set]=useState("viewer");
  return <section>
    <div className="share-line"><AgentLogo name={row.name}/><div><b>{row.name}</b><small>{setupReference(row.slot)||row.slot}</small></div>
      <select aria-label="Requested access" value={role} onChange={e=>set(e.target.value)}>
        <option value="viewer">Viewer</option><option value="full">Editor</option></select></div>
    <div className="share-line"><b>Match request number</b><code>{row.code.slice(0,3)} {row.code.slice(3)}</code></div>
    <small>{role==="viewer"?"Can view this video and shared notes.":"Can edit, import and export this video. "+row.extras} Access stays until removed. Content may reach the AI provider.</small>
    <div className="share-line"><button disabled={disabled} onClick={()=>decide("decline")}>Decline</button>
      <button disabled={disabled} className="primary" onClick={()=>decide(role)}>Allow {roleLabels[role as AgentRole].toLowerCase()} access</button></div>
  </section>;
}

type Draft={summary:string;done:string;next:string};
type NoteState={version:number;revision:number;stale:boolean;note:null|Draft & {author:string;revision:number}};
function SharedNote({call}:{call:(action:string,data?:object)=>Promise<any>}){
  const [data,setData]=useState<NoteState>();
  const [draft,setDraft]=useState<Draft>({summary:"",done:"",next:""});
  const [notice,setNotice]=useState("");
  const [saving,setSaving]=useState(false);
  async function load(){
    setSaving(true);
    try {
      const result:NoteState=await call("readHandoff");
      const {summary="",done="",next=""}=result.note??{};
      setDraft({summary,done,next});setData(result);setNotice("");
    } catch {setNotice("Couldn’t load the shared note.");}
    finally {setSaving(false);}
  }
  useEffect(()=>{void load()},[]);
  async function save(){
    if(!data)return;
    setSaving(true);
    try {
      const result=await call("saveHandoff",{note:{...draft,version:data.version,revision:data.revision,requestId:crypto.randomUUID()}});
      setData(result);setNotice("Shared note saved");
    } catch {setNotice("Couldn’t save. Copy your changes before reloading.");}
    finally {setSaving(false);}
  }
  return <section>
    <small>{data?.stale ? "Review changes since revision "+data.note?.revision : "Shared with everyone who has access to this video."}</small>
    {(["summary","done","next"] as const).map((k,i)=><label key={k}>{["Project summary","Completed","Next edit"][i]}
      <textarea maxLength={2000} rows={3} value={draft[k]} disabled={!data||saving} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}
    <small role="status">{notice || (data && "Revision "+data.revision+(data.note?" · "+data.note.author:""))}</small>
    <div className="share-line"><button disabled={saving} onClick={load}>Reload</button>
      <button disabled={saving||!data} className="primary" onClick={save}>Save note</button></div>
  </section>;
}

import React, { useEffect, useRef, useState } from "react";
import { projectRole, type AgentRole } from "../../../packages/mcp/roles";
import { AgentLogo, roleLabels, useConnections, type Permission } from "./agents-ui";
import { setupReference } from "../agent-formats";
import { ActionIcon } from "./project-menu";
import { SettingsIcon } from "./settings-icons";
import { NAMICUT_URLS, openExternalLink } from "./settings-ui";
import "./project-sharing.css";
import { onApp } from "./app-events";

function editorDetails(row: Permission) {
  return [row.folder && "Source folder", row.library && "Library", row.posting && "Publishing requests"].filter(Boolean).join(" · ");
}

export function ProjectSharing({ workspace, project, enabled, close, connect }: {
  workspace:string; project:{id:string;name:string;requests?:boolean}; enabled:boolean; close:()=>void; connect:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {permissions,refresh} = useConnections(true,workspace);
  const [tab,setTab]=useState<"Access"|"Requests"|"Handoff">(project.requests?"Requests":"Access");
  const note=useHandoff(workspace,project.id,tab==="Handoff");
  const [leaving,setLeaving]=useState<"close"|"connect">();
  function leave(action:"close"|"connect"){
    if(note.saving)return;
    if(note.draft)setLeaving(action);
    else (action==="close"?close:connect)();
  }
  const [fallback,setFallback]=useState("");
  const requests=useRequests(workspace).filter(r=>r.projectId===project.id);
  const [promotion,setPromotion]=useState<{row:Permission;value:string}>();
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
  function chooseAccess(row:typeof current[number],value:string) {
    const next=value==="default"?projectRole({...row,rules:[]},project.id):value;
    if(next==="full" && row.access!=="full" && editorDetails(row)){
      setNotice("");
      setPromotion({row,value});
    } else void change(row,value);
  }
  function dismiss(){
    if(promotion)setPromotion(undefined);
    else if(leaving)setLeaving(undefined);
    else leave("close");
  }
  return <dialog ref={dialog} className="project-share" aria-labelledby="project-share-title" onCancel={e=>{e.preventDefault();dismiss()}} onKeyDown={e=>e.stopPropagation()}>
    <header><div><h2 id="project-share-title">Share this project</h2><small>{project.name}</small></div>
      <button aria-label="Close" disabled={note.saving} onClick={dismiss}><ActionIcon name="close" size={18}/></button></header>
    {promotion ? <section className="share-promotion" role="alert">
      <strong>Make {label(promotion.row)} an Editor?</strong>
      <small>This agent can edit, import and export this video. Its existing permissions will also apply here.</small>
      <b>{editorDetails(promotion.row)}</b>
      <div className="share-line">
        <button autoFocus onClick={dismiss}>Cancel</button>
        <button className="primary" disabled={busy||!enabled} onClick={()=>{
          setPromotion(undefined);
          void change(promotion.row,promotion.value);
        }}>Allow access</button>
      </div>
    </section> : leaving ? <section role="alert" className="handoff-leave">
      <strong>Discard your unsaved handoff?</strong>
      <div className="share-line">
        <button autoFocus onClick={()=>{setLeaving(undefined);setTab("Handoff")}}>Keep editing</button>
        <button className="primary" onClick={leaving==="close"?close:connect}>Discard changes</button>
      </div>
    </section> : <>
    <nav>{(["Access","Requests","Handoff"] as const).map(v=><button key={v} aria-pressed={tab===v}
      onClick={()=>{setTab(v);setNotice("");}}>{v}{v==="Requests" && !!requests.length && " · "+requests.length}</button>)}</nav>
    {tab==="Handoff" ? <SharedNote {...note}/> : tab==="Requests" ?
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
          {role==="full" && target && editorDetails(target) && " · "+editorDetails(target)}
          {target?.rule?.role==="none" && " This removes the exclusion."}</small>
        <button className="primary" disabled={busy||!target} onClick={()=>target && change(target,role)}>Share with {target?.name??"agent"}</button>
      </section>}
    <section><strong>Who has access</strong>
      <div className="share-line"><ActionIcon name="pencil" size={22}/><b>You</b><small>Owner</small></div>
      {current.filter(r=>r.access).map(r=><div key={r.id} className="share-line">
        <AgentLogo name={r.name}/><div><b>{label(r)}</b><small>{r.rule?.created?"Created this project":r.rule?"Shared directly":r.projects==="workspace"?"All projects":"Selected projects"}</small></div>
        <select disabled={busy||!enabled} aria-label={label(r)+" access"} value={r.access} onChange={e=>chooseAccess(r,e.target.value)}>
          {(["viewer","editor","full"] as const).map(v=><option key={v} value={v}>{roleLabels[v]}</option>)}
          {r.rule && <option value="default">Default · {r.projects==="workspace"||r.projects.includes(project.id)?roleLabels[r.role]:"No access"}</option>}<option value="none">Remove access</option>
        </select>
      </div>)}
      <button className="share-add" disabled={note.saving} onClick={()=>leave("connect")}>{!enabled||permissions===null?"Agent connections":"+ Connect agent"}</button>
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
    <div className="share-cloud-waitlist">
      <SettingsIcon name="link" size={18} strokeWidth={1.8} />
      <b>Send a link to anyone</b>
      <button className="primary" onClick={() => openExternalLink(NAMICUT_URLS.cloudShare)}>
        Join Cloud waitlist
        <SettingsIcon name="out" size={12} strokeWidth={2} />
      </button>
    </div>
    </>}
    {notice && <small role="status">{notice}</small>}
    </>}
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
    const off=onApp(e=>{if(e.type==="agentConnection")void load()});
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
const fields = ["summary","done","next"] as const;
const emptyNote:Draft = {summary:"",done:"",next:""};
type Edit = {text:Draft; version:number; revision:number};

// Keep the draft in the project dialog while the user visits other tabs.
// Incoming changes update the comparison copy, never the draft's base version.
function useHandoff(workspace:string, projectId:string, active:boolean) {
  const [data,setData]=useState<NoteState>();
  const [draft,setDraft]=useState<Edit>();
  const [error,setError]=useState("");
  const [saveError,setSaveError]=useState(false);
  const [saving,setSaving]=useState(false);
  const [retry,refresh]=useState(0);
  useEffect(()=>{
    if(!active || saving)return;
    let sequence=0;
    async function load(){
      const id=++sequence;
      try {
        const latest:NoteState=await window.nami.call("agentPermissions",{workspace,projectId,action:"readHandoff"});
        if(id===sequence){setData(latest);setError("")}
      } catch {
        if(id===sequence)setError("Couldn’t load the shared note.");
      }
    }
    const off=onApp(e=>{
      if(e.projectId===projectId && (e.type==="handoff" || e.type==="changes"))void load();
    });
    void load();
    return ()=>{sequence++;off()};
  },[workspace,projectId,active,saving,retry]);

  const conflict=!!draft && !!data && (draft.version!==data.version || draft.revision!==data.revision);
  function edit(text:Draft){
    if(!data || saving)return;
    setSaveError(false);
    const saved=data.note??emptyNote;
    setDraft(fields.every(k=>text[k]===saved[k]) ? undefined : {
      text,version:draft?.version??data.version,revision:draft?.revision??data.revision
    });
  }
  async function save(){
    if(!draft || saving || conflict || error)return;
    setSaving(true);setSaveError(false);
    try {
      const latest:NoteState=await window.nami.call("agentPermissions",{action:"saveHandoff",workspace,projectId,
        note:{...draft.text,version:draft.version,revision:draft.revision,requestId:crypto.randomUUID()}});
      setData(latest);setDraft(undefined);
    } catch {
      setSaveError(true);
    } finally { setSaving(false); }
  }
  return {data,draft,edit,save,saving,error,saveError,conflict,refresh:()=>refresh(n=>n+1),
    discard:()=>setDraft(undefined),
    keep:()=>{if(draft && data)setDraft({...draft,version:data.version,revision:data.revision})}};
}

function SharedNote({data,draft,edit,save,saving,error,saveError,conflict,refresh,discard,keep}:ReturnType<typeof useHandoff>){
  const {summary,done,next}=draft?.text??data?.note??emptyNote;
  const text={summary,done,next};
  return <section className="handoff">
    <small className="handoff-audience"><ActionIcon name="share"/>Everyone with project access can read this note.</small>
    {error && <div role="alert">{error} <button onClick={refresh}>Try again</button></div>}
    {saveError && draft && !conflict && <small role="alert">Couldn’t save. Your draft is still here.</small>}
    {conflict && data && <div className="handoff-conflict" role="alert">
      <strong>{draft?.version!==data.version?"The shared note changed.":"The timeline changed."}</strong>
      {draft?.version!==data.version && <div className="handoff-latest">
        {data.note?.author} · Latest note
        {fields.map(k=>data.note?.[k] && <p key={k}>{data.note[k]}</p>)}
      </div>}
      <small>Review the changes before saving over this version.</small>
      <button onClick={keep}>Keep my draft</button>
    </div>}
    {!conflict && data?.stale && <small role="status">The timeline changed since this note was saved. Check the edit first.</small>}
    {fields.map((key,i)=><label key={key}>{["Project summary","Completed","Next edit"][i]}
      <textarea maxLength={2000} rows={2} value={text[key]} disabled={!data||saving}
        onChange={e=>edit({...text,[key]:e.target.value})}/></label>)}
    <div className="share-line handoff-actions">
      <small role="status">{saving?"Saving…":draft?<><i/>Unsaved changes</>:data?.note?
        <><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5 11-11" stroke="currentColor" fill="none" strokeWidth="2"/></svg>Saved by {data.note.author==="You"?"you":data.note.author}</>:null}</small>
      {draft && <button disabled={saving} onClick={discard}>Discard</button>}
      <button disabled={saving||!draft||conflict||!!error} className="primary" onClick={save}>Save note</button>
    </div>
  </section>;
}

import React, { useEffect, useRef, useState } from "react";
import { projectRole, type AgentRole } from "../../../packages/mcp/roles";
import { AgentLogo, roleLabels, useConnections, type Permission } from "./agents-ui";
import { setupReference } from "../agent-formats";
import { ActionIcon } from "./project-menu";
import "./project-sharing.css";

export function ProjectSharing({ workspace, project, enabled, close, connect }: {
  workspace:string; project:{id:string;name:string}; enabled:boolean; close:()=>void; connect:()=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const {permissions,refresh} = useConnections(true,workspace);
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
      <div className="share-line"><AgentLogo name="You"/><b>You</b><small>Owner</small></div>
      {current.filter(r=>r.access).map(r=><div key={r.id} className="share-line">
        <AgentLogo name={r.name}/><div><b>{label(r)}</b><small>{r.rule?.created?"Created this project":r.rule?"Shared directly":r.projects==="workspace"?"All projects":"Selected projects"}</small></div>
        <select disabled={busy||!enabled} aria-label={label(r)+" access"} value={r.access} onChange={e=>change(r,e.target.value)}>
          {(["viewer","editor","full"] as const).map(v=><option key={v} value={v}>{roleLabels[v]}</option>)}
          {r.rule && <option value="default">Use default</option>}<option value="none">Remove access</option>
        </select>
      </div>)}
      <button className="share-add" onClick={connect}>{!enabled||permissions===null?"Agent connections":"+ Connect agent"}</button>
    </section>
    {notice && <small role="status">{notice}</small>}
  </dialog>;
}

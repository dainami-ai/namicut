import React, { useEffect, useRef, useState } from "react";
import type { binDetails } from "../../../packages/project-core/bin-files";
import { words } from "../../../packages/project-core/platform-words";
import { Dialog } from "./layer";
import { useDialogFocus } from "./dialog-focus";
import { ActionIcon } from "./project-menu";

type Item={id:string; name:string; removedAt:string};
type Detail=Awaited<ReturnType<typeof binDetails>>;
const size=(n:number)=> n<1000 ? n+" B" : new Intl.NumberFormat(undefined,{maximumFractionDigits:1})
  .format(n>=1e9?n/1e9:n>=1e6?n/1e6:n/1e3)+(n>=1e9?" GB":n>=1e6?" MB":" KB");
const total=(d:Detail)=>d.sizes.recordings+d.sizes.exports+d.sizes.other;

export function WorkspaceBin({workspace,projects,busy,send}:{
  workspace:string; projects:unknown; busy:boolean; send:(m:string,a?:any)=>Promise<any>;
}){
  const [items,setItems]=useState<Item[]>([]);
  const [details,setDetails]=useState<Record<string,Detail|null>>({});
  const [open,setOpen]=useState(false);
  const [expanded,expand]=useState("");
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const root=useRef<HTMLDivElement>(null);
  useDialogFocus(root,open,true);
  useEffect(()=>{
    let current=true;
    if(workspace) void window.nami.call("workspaceBin",{}).then((rows:Item[])=>{
      if(!current)return;
      setItems(rows);
      if(!rows.length)setOpen(false);
    }).catch(()=>{if(current){setOpen(false);setItems([])}});
    return ()=>{current=false};
  },[workspace,projects,open]);
  useEffect(()=>{
    if(!open)return;
    let current=true;
    // Only walk files on demand. Do not queue a scan per project on Home.
    void (async()=>{
      for(const {id} of items){
        const result=await window.nami.call("binProject",{workspace,id}).catch(()=>null);
        if(!current)return;
        setDetails(prev=>({...prev,[id]:result}));
      }
    })();
    return ()=>{current=false};
  },[items,open,workspace]);
  async function act(id:string,action:"restore"|"delete"|"reveal"){
    if(working)return;
    setWorking(true); setError("");
    try{
      const args={workspace,id,action,stamp:details[id]?.stamp};
      const done=await window.nami.call(action==="restore"?"restoreProject":"binProject",args);
      if(done && action!=="reveal"){
        setItems(rows=>rows.filter(row=>row.id!==id));
        if(items.length===1)setOpen(false);
        expand("");
        await send("projects");
      }
    } catch(e:any){
      setError(String(e.message||e).replace(/^Error invoking remote method 'nami:call': Error: /,""));
    } finally {setWorking(false)}
  }
  if(!items.length)return null;
  const close=()=>{if(!working)setOpen(false)};
  const known=items.every(item=>details[item.id]);
  return <>
    <button className="home-bin" aria-label="Bin" onClick={()=>{
      setDetails({}); setOpen(true); expand(""); setError("");
    }}><ActionIcon name="trash"/>Bin<span>{items.length}</span></button>
    {open && <Dialog label="NamiCut Bin" className="modal workspace-bin" onClose={close}>
      <div ref={root} tabIndex={-1}>
        <div className="bin-heading">
          <h2>NamiCut Bin</h2>
          {known && <span>{size(items.reduce((n,item)=>n+total(details[item.id]!),0))} used</span>}
          <button aria-label="Close" onClick={close}><ActionIcon name="close" size={18}/></button>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="bin-rows">{items.map(({id,name,removedAt})=>{
          const d=details[id],shown=expanded===id;
          return <div key={id} className={"bin-item"+(shown?" expanded":"")}>
            <div className="bin-row">
              <button className="bin-info" aria-expanded={shown} onClick={()=>expand(shown?"":id)}>
                <img alt="" src={d?.picture||"./start/start-imp.webp"}/>
                <span><strong>{name}</strong><small>Removed {new Date(removedAt).toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"})}</small></span>
              </button>
              {d && <b>{size(total(d))}</b>}
              <button className="home-bin" disabled={busy||working} onClick={()=>act(id,"restore")}><ActionIcon name="unarchive"/>Restore</button>
              <button aria-label={"Details for "+name} aria-expanded={shown} onClick={()=>expand(shown?"":id)}><ActionIcon name="chevron" size={18}/></button>
            </div>
            {shown && <div className="bin-details">
              {!d ? d===null?"Check the original folder and reconnect the drive.":"Checking files…" : <>
                <div className="bin-path"><ActionIcon name="folder" size={18}/><span title={d.dir}>{d.relative}</span>
                  <button className="home-bin" disabled={working} onClick={()=>act(id,"reveal")}>Show in {words.files}</button>
                </div>
                <div className="bin-meter">{Object.values(d.sizes).map((n,i)=><i key={i} style={{flex:n}}/>)}</div>
                <div className="bin-legend">{Object.values(d.sizes).map((n,i)=><span key={i}>{["Recordings","Exports","Other files"][i]} <b>{size(n)}</b></span>)}</div>
                {d.stamp && <button className="bin-delete" disabled={busy||working} onClick={()=>act(id,"delete")}><ActionIcon name="trash"/>Delete permanently…</button>}
              </>}
            </div>}
          </div>
        })}</div>
      </div>
    </Dialog>}
  </>;
}

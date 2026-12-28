import React, { useEffect, useRef, useState } from "react";
import type { CommunityEntry } from "../../../packages/motion/community";

const errorText=(e:unknown)=>{
  const text=String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
  if(/checksum|archive/i.test(text))return "The download is damaged. Try again.";
  if(/fetch failed|Download failed|network/i.test(text))return "Cannot download. Check your internet, then try again.";
  return text;
};
export const starterSize=(bytes=0)=>bytes<950_000?`${Math.max(1,Math.round(bytes/1000))} KB`:`${(bytes/1e6).toFixed(bytes<9_950_000?1:0)} MB`;

export function useStarters(workspace:string) {
  const [starters,setStarters]=useState<CommunityEntry[]>([]);
  useEffect(()=>{
    let live=true;
    window.nami.call("communityList").then((all:CommunityEntry[])=>{if(live)setStarters(all.filter(e=>e.starter));}).catch(()=>{});
    return ()=>{live=false;};
  },[workspace]);
  return starters;
}
function Cover({entry}:{entry:CommunityEntry}) {
  const [url,setUrl]=useState<string>();
  useEffect(()=>{
    let live=true;
    window.nami.call("communityCover",{id:entry.id}).then(v=>{if(live)setUrl(v||undefined);}).catch(()=>{});
    return ()=>{live=false;};
  },[entry.id]);
  return <div className="library-cover">{url&&<img src={url} alt=""/>}</div>;
}
const DownloadIcon=()=><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5l5 5 5-5M4 20h16"/></svg>;

export function StarterCards({entries,open}:{entries:CommunityEntry[];open:(e:CommunityEntry)=>void}) {
  if(!entries.length)return null;
  return <section className="lib-section lib-style">
    <div className="lib-heading"><h3>Download</h3></div>
    <div className="lib-grid">{entries.map(e=><article className="lib-card" key={e.id}>
      <button className="lib-open" data-item={e.id} onClick={()=>open(e)}>
        <Cover entry={e}/>
        <span className="lib-caption"><strong>{e.name}</strong><span>{e.category||e.compatibility}</span></span>
      </button>
      <span className="lib-size"><DownloadIcon/>{starterSize(e.bytes)}</span>
    </article>)}</div>
  </section>;
}
export function StarterDetail({entry,onReady}:{entry:CommunityEntry;onReady:()=>void}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const request=useRef("");
  // Leaving the page stops an unfinished download.
  useEffect(()=>()=>{if(request.current)void window.nami.call("communityCancel",{requestId:request.current});request.current="";},[]);
  async function download(){
    const id=crypto.randomUUID();
    request.current=id;setBusy(true);setError("");
    try {
      const installed=await window.nami.call("communityInstalled",{rootId:"private",id:entry.id});
      if(request.current!==id)return; // Canceled or left before the download began.
      await window.nami.call("communityInstall",{id:entry.id,rootId:"private",expectedIndexDigest:installed.digest,intent:"install",requestId:id});
      if(request.current===id){request.current="";onReady();}
    }catch(e){if(request.current===id){request.current="";setError(errorText(e));setBusy(false);}}
  }
  function cancel(){
    void window.nami.call("communityCancel",{requestId:request.current});
    request.current="";setBusy(false);
  }
  const required=entry.inputs?.filter(i=>i.required)??[],optional=entry.inputs?.filter(i=>!i.required)??[];
  return <div className={"library-style-detail"+(entry.portrait?" lib-vertical":"")}>
    <div className="library-preview-column"><Cover entry={entry}/></div>
    <div className="lib-summary">
      <h2>{entry.name}</h2>
      <p>{entry.description}</p>
      {!!entry.inputs?.length&&<div className="lib-needs">
        <h4>What you need</h4>
        {required.map((r,i)=><p key={i}>{r.label}</p>)}
        {!!optional.length&&<p className="lib-optional">Optional · {optional.map(r=>r.label).join(" · ")}</p>}
      </div>}
      <div className="library-browser-actions">
        <button className="primary lib-download" disabled={busy} onClick={()=>void download()}><DownloadIcon/>{busy?"Downloading…":`Download · ${starterSize(entry.bytes)}`}</button>
        {busy&&<button onClick={cancel}>Cancel</button>}
      </div>
      {error&&<p role="alert">{error}</p>}
    </div>
  </div>;
}

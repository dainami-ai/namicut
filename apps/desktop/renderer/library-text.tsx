import React, { useLayoutEffect, useRef, useState } from "react";
import { Line } from "./library-icons";
import { errorText } from "./library-visuals";

const inline=(text:string)=>text.split(/(\*\*.+?\*\*|`[^`]+`)/g).map((part,i)=>/^\*\*.+\*\*$/.test(part)?<b key={i}>{part.slice(2,-2)}</b>:/^`.+`$/.test(part)?<code key={i}>{part.slice(1,-1)}</code>:part);
/** Markdown as plain words. Links, pictures and page code stay text, so an item's words can never load or open anything. */
export function Prose({text}:{text:string}) {
  const out:React.ReactNode[]=[];let code:string[]|undefined;
  text.replace(/\r\n/g,"\n").split("\n").forEach((line,i)=>{
    if(/^\s*```/.test(line)){if(code){out.push(<pre key={i}>{code.join("\n")}</pre>);code=undefined;}else code=[];return;}
    if(code)return void code.push(line);
    const row=line.trim();
    if(!row)return;
    const title=/^(#{1,6}) +(.+)$/.exec(row),item=/^(?:([-*])|(\d+\.)) +(.+)$/.exec(row);
    if(title)out.push(title[1].length<3?<h4 key={i}>{inline(title[2])}</h4>:<h5 key={i}>{inline(title[2])}</h5>);
    else if(item)out.push(<p className="li" key={i}><span>{item[2]??"•"}</span><span>{inline(item[3])}</span></p>);
    else out.push(<p key={i}>{inline(row)}</p>);
  });
  if(code)out.push(<pre key="end">{code.join("\n")}</pre>);
  return <>{out}</>;
}

/** One box for all the words: short at first, the whole text on request, and one page to edit. */
export function Instructions({text,onSave,onCopy,onEditing}:{text:string;/** Own items only. */onSave?:(text:string)=>Promise<void>;onCopy?:()=>void;onEditing:(on:boolean)=>void}) {
  const box=useRef<HTMLDivElement>(null),[all,setAll]=useState(false),[short,setShort]=useState(true),[draft,setDraft]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useLayoutEffect(()=>{
    const el=box.current;if(!el||all)return;
    const measure=()=>setShort(el.scrollHeight<=el.clientHeight+2);
    measure();
    const watch=new ResizeObserver(measure);watch.observe(el);
    return ()=>watch.disconnect();
  },[text,all,draft===null]);
  const edit=(next:string|null)=>{setDraft(next);setError("");onEditing(next!==null);};
  if(draft!==null)return <form className="lib-paper editing" onSubmit={async e=>{e.preventDefault();setBusy(true);setError("");try{if(draft!==text)await onSave!(draft);edit(null);}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>
    <textarea aria-label="Instructions" spellCheck={false} autoFocus value={draft} disabled={busy} onFocus={e=>e.currentTarget.setSelectionRange(0,0)} onChange={e=>setDraft(e.target.value)}/>
    <div className="lib-paper-bar"><button className="primary" disabled={busy||!draft.trim()}>{busy?"Saving…":"Save"}</button><button type="button" disabled={busy} onClick={()=>edit(null)}>Cancel</button>{error&&<span role="alert">{error}</span>}</div>
  </form>;
  return <div className={"lib-paper"+(all?" all":short?" short":"")}>
    <div className="lib-words" ref={box}>{text?<Prose text={text}/>:<p>No instructions yet.</p>}</div>
    {(onSave||onCopy||!short||all)&&<div className="lib-paper-bar">
      {onSave?<button onClick={()=>edit(text)}><Line name="pencil" size={15}/>Edit</button>:onCopy&&<button onClick={onCopy}><Line name="copy" size={15}/>Make a copy to edit</button>}
      {(!short||all)&&<button className="lib-all" onClick={e=>{const paper=e.currentTarget.closest(".lib-paper");setAll(!all);if(all)requestAnimationFrame(()=>paper?.scrollIntoView({block:"nearest"}));}}>{all?"Show less":"Show all"}<Line name={all?"shut":"open"} size={15} weight={2}/></button>}
    </div>}
  </div>;
}

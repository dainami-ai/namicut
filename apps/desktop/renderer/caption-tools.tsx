import React, { useEffect, useRef, useState } from "react";
import { timelineTranscript, type Command, type Project } from "../../../packages/project-core/index";
export function CaptionTools({project,assetIds,busy,edit,openRequest=0}:{
  project:Project;assetIds:string[];busy:boolean;edit:(c:Command)=>Promise<any>;
  /** Bumped by the folded transcript strip's CC button: open this menu. */
  openRequest?:number;
}) {
  const [size,setSize]=useState(1),[replaceManual,setReplaceManual]=useState(false);
  const ref=useRef<HTMLDetailsElement>(null),manual=project.captions?.some(c=>!c.wordIds);
  const label=project.captions?.length?"Update captions":"Create captions";
  useEffect(()=>{if(openRequest&&ref.current)ref.current.open=true;},[openRequest]);
  return <details className="transcript-popover caption-popover" ref={ref}>
    <summary aria-label={label}><span>CC <span>{label}</span></span><svg className="dd-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg></summary>
    <div className="transcript-popover-body">
      <label>Display<select aria-label="Words per caption" value={size} onChange={e=>setSize(Number(e.target.value))}>
        <option value={1}>One word at a time</option><option value={3}>Up to 3 words</option><option value={5}>Up to 5 words</option>
      </select></label>
      {manual&&<label className="transcript-check"><input type="checkbox" checked={replaceManual} onChange={e=>setReplaceManual(e.target.checked)}/>Replace manual and older captions</label>}
      <button disabled={busy||!timelineTranscript(project,assetIds).length} onClick={async()=>{
        const result=await edit({type:"captions",assetIds,wordsPerCaption:size,preserveManual:!replaceManual});
        if(result!==null&&ref.current)ref.current.open=false;
      }}>{label}</button>
    </div>
  </details>;
}

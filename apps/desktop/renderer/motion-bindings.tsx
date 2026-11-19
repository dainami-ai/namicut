import React,{useMemo,useState} from "react";
import {timelineTranscript,seconds,ticks,type Project,type Clip,type Motion,type Command} from "../../../packages/project-core/index";
export function MotionBindings({project,clip,motion,edit,disabled}:{project:Project;clip:Clip;motion:Motion;edit:(c:Command)=>unknown;disabled:boolean}){
  const words=useMemo(()=>timelineTranscript(project),[project]);
  const variables=Object.entries(motion.parameters).filter(([,v])=>typeof v==="string"||typeof v==="number");
  const [variable,setVariable]=useState(variables[0]?.[0]||""),[kind,setKind]=useState<"word"|"transcript">("word"),[target,setTarget]=useState(""),[index,setIndex]=useState(0),[offset,setOffset]=useState(0);
  const options=words.filter(w=>w.instanceId),selected=options.find(w=>`${w.instanceId}:${w.id}`===target);
  const string=typeof motion.parameters[variable]==="string";
  const bind=()=>{
    if(!variable||kind==="word"&&!selected)return;
    const binding={variable,kind,...(kind==="word"?{instanceId:selected!.instanceId,wordId:selected!.id,offset:ticks(offset),...(string?{index}:{})}:{})};
    void edit({type:"patch",id:clip.id,value:{bindings:[...(clip.bindings||[]).filter(b=>b.variable!==variable||b.index!==binding.index),binding]}});
  };
  return <details className="template-help"><summary>Follow transcript</summary>
    {(clip.bindings||[]).map((b,i)=><div className="form-row" key={i}><span>{b.variable}{b.index!==undefined?` · cue ${b.index+1}`:""}</span><button disabled={disabled} onClick={()=>edit({type:"patch",id:clip.id,value:{bindings:clip.bindings!.filter((_,j)=>i!==j)}})}>Unbind</button></div>)}
    <label className="form-label">Variable<select value={variable} onChange={e=>{setVariable(e.target.value);setKind("word")}}>{variables.map(([key])=><option key={key}>{key}</option>)}</select></label>
    <label className="form-label">Follow<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="word">One spoken word</option>{string&&<option value="transcript">Edited word list (JSON)</option>}</select></label>
    {kind==="word"&&<><label className="form-label">Spoken occurrence<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose a word</option>{options.map(w=><option key={`${w.clipId}:${w.id}`} value={`${w.instanceId}:${w.id}`}>{seconds(w.start).toFixed(2)}s · {w.text}</option>)}</select></label>
      {string&&<label className="form-label">Cue number<input type="number" min="1" max="100" value={index+1} onChange={e=>setIndex(Math.max(0,Math.min(99,e.target.valueAsNumber-1||0)))}/></label>}
      <label className="form-label">Offset (s)<input type="number" step="0.01" value={offset} onChange={e=>setOffset(e.target.valueAsNumber||0)}/></label></>}
    <button disabled={disabled||!variable||kind==="word"&&!selected} onClick={bind}>Bind to transcript</button>
  </details>;
}

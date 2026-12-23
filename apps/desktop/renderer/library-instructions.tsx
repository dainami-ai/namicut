import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import type { RequirementResult } from "../../../packages/motion/library-instructions";
const message=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
const key=(item:LibraryItem)=>`${item.collectionId.slice(item.rootId.length+1)}:${item.itemId}`;
const pinKey=(pin:any)=>`${pin.ref.collectionId}:${pin.ref.itemId}`;
export function Requirements({values}:{values:RequirementResult[]}) {
  return <section className="instruction-requirements"><h4>Requirements</h4>{values.length?<ul>{values.map(r=><li key={r.id}><div><strong>{r.label}</strong><span className={`requirement-state ${r.status}`}>{({available:"✓ Available",missing:"! Missing",unsupported:"— Unsupported",unknown:"? Check with your agent"})[r.status]}</span></div><p>{r.status==="available"&&r.path?`File found: ${r.path}`:r.status==="unknown"?"Check this tool or capability in your external agent.":r.evidence}{r.provider?` · Provider: ${r.provider}`:""}{r.required?" · Required":""}</p></li>)}</ul>:<p className="library-preview-meta">None declared. Your agent should read the method for any setup it needs.</p>}</section>;
}
export function InstructionDetail({item,project,onState,onEdit,onFile}:{item:LibraryItem;project:Project|null;onState:(v:any)=>void;onEdit:(v:any)=>void;onFile:(path:string)=>void}) {
  const [data,setData]=useState<any>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let live=true;setData(null);setError("");window.nami.call("libraryInstruction",{id:item.id}).then(v=>{if(live)setData(v);}).catch(e=>{if(live)setError(message(e));});return()=>{live=false;};},[item.id,attempt]);
  const [copied,setCopied]=useState(false);
  const selected=project?.library?.instructions?.find(p=>pinKey(p)===key(item));
  return <div className="instruction-detail"><div className="instruction-reading"><pre tabIndex={0} aria-label="Instruction text">{data?data.text:"Loading instructions…"}</pre><div className="library-browser-actions"><button disabled={!data||busy} onClick={()=>onEdit(data)}>Edit a copy…</button><button onClick={()=>onFile(item.contentPath||item.path)}>Source files</button></div></div><aside className="library-control-panel">
    {project&&<><button className="library-add" disabled={!project||!data||busy||selected?.ref.digest===data.digest} onClick={async()=>{if(!project||!data)return;setBusy(true);setError("");try{const instructions=[...(project.library?.instructions||[]).filter(p=>pinKey(p)!==key(item)).map(p=>({pinDigest:p.ref.digest})),{id:item.id,digest:data.digest}];onState(await window.nami.call("selectGuidance",{projectId:project.id,revision:project.revision,instructions}));}catch(e){setError(message(e));}finally{setBusy(false);}}}>{!data?"Loading…":busy?"Saving…":selected?.ref.digest===data?.digest?"Included in this video":selected?"Update saved instructions":"Include in this video"}</button>
    <p className="library-preview-meta">Saves a copy with this video for your external agent to read.</p></>}
    <h4>Skill instructions</h4>
    <button disabled={!data} onClick={async()=>{try{await navigator.clipboard.writeText(data.text);setCopied(true);}catch{setError("Copy the selected text manually.");}}}>{copied?"Copied":"Copy instructions"}</button>
    {!!data?.checks?.length&&<Requirements values={data.checks}/>}
    {data?.files.some((f:any)=>!["guide","manifest"].includes(f.role))&&<section><h4>Included files</h4><ul className="instruction-files">{data.files.filter((f:any)=>!["guide","manifest"].includes(f.role)).map((f:any)=><li key={f.path}>{f.path}</li>)}</ul></section>}
    {error&&<div className="library-detail-error" role="alert"><p>{error}</p><button disabled={busy} onClick={()=>setAttempt(v=>v+1)}>Retry</button></div>}
  </aside></div>;
}
export function ProjectInstructions({project,onState}:{project:Project;onState:(v:any)=>void}) {
  const [context,setContext]=useState<any>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{let live=true;setContext(null);setError("");window.nami.call("projectContext",{projectId:project.id}).then(v=>{if(live)setContext(v);}).catch(e=>{if(live)setError(message(e));});return()=>{live=false;};},[project.id,project.revision]);
  return <section className="project-instructions"><h3>Project context</h3><p className="library-preview-meta">Saved guidance for {project.name}. Your external agent reads this video's selected copies.</p>
    {error&&<p role="alert">{error}</p>}
    {!context&&!error&&<p role="status">Reading saved context…</p>}
    {context&&!context.style&&!context.instructions.length&&<div className="library-empty">Choose a style or include instructions from My Library to give this video guidance.</div>}
    {!!context?.style?.pin.lessons?.length&&<section><h4>Saved preferences</h4>
      {context.style.pin.lessons.map((lesson:{key:string;when:string;use:string})=><p key={lesson.key}><strong>{lesson.when}</strong> {lesson.use}</p>)}
    </section>}
    {context?.style&&<details className="instruction-snapshot" open><summary><span>Style · {context.style.pin.name}</span><span>{context.style.pin.ref.version==="0.0.0"?"Saved copy":"v"+context.style.pin.ref.version}</span></summary><pre tabIndex={0}>{context.style.text}</pre></details>}
    {context?.pack&&<details className="instruction-snapshot" open>
      <summary><span>{context.pack.direction.item.name}</span><span>Starting skill</span></summary>
      <pre tabIndex={0}>{context.pack.direction.text}</pre>
      <ul className="instruction-files">{context.pack.members.filter((m:LibraryItem)=>m.id!==context.pack.entry).map((m:LibraryItem)=><li key={m.id}>{m.name} · {m.kind==="instruction"?"Skill":m.kind} · v{m.version}</li>)}</ul>
    </details>}
    {context?.instructions.map((v:any)=><details className="instruction-snapshot" open key={v.pin.ref.digest}><summary><span>{v.pin.name}</span><span>{v.pin.ref.version==="0.0.0"?"Saved source":`Version ${v.pin.ref.version}`}</span></summary><pre tabIndex={0} aria-label={`Saved ${v.pin.name}`}>{v.text}</pre><Requirements values={v.requirements}/><button disabled={busy} onClick={async()=>{setBusy(true);setError("");try{onState(await window.nami.call("selectGuidance",{projectId:project.id,revision:project.revision,instructions:(project.library?.instructions||[]).filter(p=>p.ref.digest!==v.pin.ref.digest).map(p=>({pinDigest:p.ref.digest}))}));}catch(e){setError(message(e));}finally{setBusy(false);}}}>Remove from this video</button></details>)}
    {!!context?.materials.some((f:any)=>f.role!=="pack")&&<section><h4>Saved materials</h4><ul className="instruction-files">{context.materials.filter((f:any)=>f.role!=="pack").map((f:any)=><li key={f.path}>{f.path.split("/").at(-1)} <span>· {f.role}</span></li>)}</ul></section>}
  </section>;
}
const slug=(v:string)=>v.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100);
export function InstructionEditor({source,onCancel,onSaved}:{source:any|null;onCancel:()=>void;onSaved:()=>void}) {
  const [name,setName]=useState(source?`${source.item.name} copy`:""),[text,setText]=useState(source?.text||""),[itemId,setId]=useState(source?`${slug(source.item.name)}-copy`:""),[version,setVersion]=useState("1.0.0");
  const [folder,setFolder]=useState(""),[destination,setDestination]=useState<any>(null),[collectionId,setCollection]=useState("my-instructions"),[plan,setPlan]=useState<any>(null),[requestId,setRequestId]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [mode,setMode]=useState("copy");
  const [requirements,setRequirements]=useState(source?JSON.stringify(source.requirements,null,2):"[]");
  const invalidate=()=>{setPlan(null);setError("");};
  async function choose(browse=false) {setBusy(true);setError("");setPlan(null);try{const d=await window.nami.call("libraryWriteFolder",browse?{}:{path:folder});if(d){setDestination(d);setFolder(d.path);setCollection(d.index?.id||"my-instructions");}}catch(e){setError(message(e));}finally{setBusy(false);}}
  return <form className="instruction-editor" onSubmit={async e=>{e.preventDefault();setBusy(true);setError("");try{
    if(plan){await window.nami.call("librarySave",{planId:plan.planId,intent:"save",requestId});onSaved();}
    else {const requirementsValue=JSON.parse(requirements);const p=await window.nami.call("librarySavePlan",{destinationRootId:destination.id,collectionId,itemId,name,version,text,sourceId:source?.item.id,requirements:requirementsValue,expectedIndexDigest:destination.digest});setPlan(p);setRequestId(crypto.randomUUID());}
  }catch(e){setError(message(e));}finally{setBusy(false);}}}>
    <div className="library-detail-heading"><div><h3>{source?"Edit an instruction copy":"New instructions"}</h3><p className="library-preview-meta">Save plain files in a library folder. Existing versions stay intact.</p></div><button type="button" disabled={busy} onClick={onCancel}>Cancel</button></div>
    {source?.item.version&&<div className="instruction-save-mode" aria-label="Save as"><button type="button" aria-pressed={mode==="copy"} disabled={busy} onClick={()=>{invalidate();setMode("copy");setName(`${source.item.name} copy`);setId(`${slug(source.item.name)}-copy`);setVersion("1.0.0");}}>New copy</button><button type="button" aria-pressed={mode==="version"} disabled={busy} onClick={()=>{invalidate();setMode("version");setName(source.item.name);setId(source.item.itemId);const v=source.item.version.split(".").map(Number);setVersion(`${v[0]}.${v[1]}.${v[2]+1}`);}}>New version</button></div>}
    <label>Name<input required value={name} disabled={busy} onChange={e=>{invalidate();setName(e.target.value);if(mode==="copy"&&(!itemId||itemId===slug(name)))setId(slug(e.target.value));}}/></label>
    <label>Instructions<textarea className="instruction-text-editor" required value={text} disabled={busy} onChange={e=>{invalidate();setText(e.target.value);}}/></label>
    <details className="instruction-advanced"><summary>Requirements</summary><label>Declarations (JSON)<textarea value={requirements} disabled={busy} onChange={e=>{invalidate();setRequirements(e.target.value);}}/></label><p className="library-preview-meta">Optional file, font, runtime, external tool or capability declarations. Keep [] for plain instructions.</p></details>
    <div className="instruction-destination"><label>Save folder<input value={folder} placeholder="Paste a library folder location" disabled={busy} onChange={e=>{invalidate();setDestination(null);setFolder(e.target.value);}}/></label><button type="button" disabled={busy||!folder.trim()} onClick={()=>void choose()}>Use folder</button><button type="button" disabled={busy} onClick={()=>void choose(true)}>Browse…</button></div>
    <details className="instruction-advanced"><summary>File identity and version · {version}</summary><div className="instruction-editor-fields"><label>Item ID<input required value={itemId} disabled={busy} onChange={e=>{invalidate();setId(e.target.value);}}/></label><label>Version<input required value={version} disabled={busy} onChange={e=>{invalidate();setVersion(e.target.value);}}/></label>{destination&&<label>Collection ID<input value={collectionId} disabled={busy||!!destination.index} onChange={e=>{invalidate();setCollection(e.target.value);}}/></label>}</div></details>
    {plan&&<div className="instruction-save-preview"><strong>{plan.name} · {plan.version}</strong><p>{plan.files.length} files will be saved in {folder}.</p><ul className="instruction-files">{plan.files.map((f:string)=><li key={f}>{f}</li>)}</ul></div>}
    {error&&<p role="alert">{error}</p>}
    <div className="library-browser-actions"><button className="library-add" disabled={busy||!destination||!name.trim()||!text.trim()} type="submit">{busy?"Preparing…":plan?"Save instructions":"Review save"}</button>{plan&&<button type="button" disabled={busy} onClick={invalidate}>Back to editing</button>}</div>
  </form>;
}

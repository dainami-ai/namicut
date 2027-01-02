import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import { splitInstructions } from "../../../packages/motion/instructions-text";
import type { LibraryPage } from "../../../packages/motion/library-page";
import type { ShelfRow, ShelfSound } from "../../../packages/motion/shelf";
import { useDialogFocus } from "./dialog-focus";
import { MoreButton, LocalWave, RowMenu, ShelfWave, audioName, type MenuRow } from "./library-cards";
import { LibraryIcon, Line, NEEDS, needIcon } from "./library-icons";
import { Instructions, Prose } from "./library-text";
import { Cover, LiveGraphic, LocalFilm, LocalMedia, errorText, isAudio, shelfUrl, useMedia } from "./library-visuals";
import { toast } from "./toast";

export type Scene={id?:string;name:string;note?:string;still?:string;film?:string;item?:LibraryItem};
type View={kind:"style"|"graphic"|"instruction"|"other";name:string;version?:string;line:string;aspect?:string;needs:string[];text:string;scenes:Scene[];sounds:{name:string;note?:string;wave:React.ReactNode}[]};
const required=(inputs?:{label:string;required:boolean}[])=>inputs?.filter(i=>i.required).map(i=>i.label)??[];
const byKind=(kind:string)=>kind==="transition"?"graphic":kind as View["kind"];

/** The same page for a community item and for one on this computer. Films come from the community when it has this exact scene. */
function viewOf(row:ShelfRow|undefined,page:LibraryPage|undefined,films:Map<string,string>):View {
  if(row)return {kind:byKind(row.kind),name:row.name,version:row.version,line:row.description,aspect:row.aspect,needs:required(row.inputs),text:row.text??page?.text??"",
    scenes:(row.scenes??[]).map(s=>({name:s.name,note:s.note,still:shelfUrl(s.cover),film:s.film&&shelfUrl(s.film),item:page?.scenes.find(p=>p.item.name===s.name)?.item})),
    sounds:(row.sounds??[]).map((s:ShelfSound)=>({name:s.name,note:s.note,wave:<ShelfWave sound={s}/>}))};
  const {item}=page!,film=(p?:string)=>p&&films.has(p)?shelfUrl(films.get(p)!):undefined;
  return {kind:["style","graphic","instruction"].includes(item.kind)&&(item.kind!=="graphic"||item.native)?item.kind as View["kind"]:"other",name:isAudio(item)?audioName(item.name):item.name,version:item.version,line:item.description,aspect:item.aspect,needs:required(item.inputs),text:page!.text,
    scenes:page!.scenes.map(s=>({id:s.item.id,name:s.item.name,note:s.note,film:film(s.picture),item:s.item})),
    sounds:page!.sounds.map(s=>({name:s.name,note:s.note,wave:<LocalWave rootId={item.rootId} path={s.path} name={s.name} note={s.note}/>}))};
}

function MaterialView({item}:{item:LibraryItem}) {
  const {ref,url,problem}=useMedia(item),video=/\.(mp4|mov|webm)$/i.test(item.path);
  return <div ref={ref}>{isAudio(item)?<LocalWave rootId={item.rootId} path={item.path} name={audioName(item.name)}/>:!url?<p>{problem}</p>:video?<LocalMedia url={url} video/>:<img className="library-media" src={url} alt=""/>}</div>;
}

type Props={
  row?:ShelfRow;page?:LibraryPage;films:Map<string,string>;error?:string;
  /** The main button: its words, and what it does. Nothing when this cannot go on a video. */
  use?:{label:string;disabled?:boolean;primary?:boolean;run:()=>void};job?:{done:number};failed?:string;onStop:()=>void;onUpdate?:()=>void;
  menu:MenuRow[];onCopy?:()=>void;editing:boolean;setEditing:(on:boolean)=>void;onBusy:(on:boolean)=>void;save?:(changes:object)=>Promise<void>;/** Choose another film for this style. */onFilm?:()=>void;onFile?:()=>void;
};
export function ItemPage({row,page,films,error,use,job,failed,onStop,onUpdate,menu,onCopy,editing,setEditing,onBusy,save,onFilm,onFile}:Props) {
  const [failedFilm,setFailedFilm]=useState(false);
  const [tab,setTab]=useState("Scenes"),[shown,setShown]=useState<number|null>(null);
  if(!row&&!page)return error?<p role="alert">{error}</p>:<p role="status">Loading…</p>;
  const v=viewOf(row,page,films),item=page?.item;
  const actions=<>
    <div className="library-browser-actions">
      {use&&<button className={use.primary===false?"":"primary lib-use"} disabled={use.disabled||!!job} onClick={use.run}>{job?job.done<1?`Getting it ready ${Math.round(job.done*100)}%`:"Almost ready…":use.label}</button>}
      {job&&<button onClick={onStop}>Cancel</button>}
      {onUpdate&&!job&&<button onClick={onUpdate}>Update</button>}
      {save&&<button onClick={()=>setEditing(true)}>Edit</button>}
      {onFile&&<button onClick={onFile}>Show file</button>}
      {!!menu.length&&<MoreButton name={v.name} rows={menu}/>}
    </div>
    {(failed||error)&&<p role="alert">{failed||error}</p>}
  </>;
  const summary=editing&&save?<EditForm view={v} save={save} close={()=>setEditing(false)}/>:<>
    <h2>{v.name}</h2>
    {v.version&&<p className="lib-version">Version {v.version.replace(/\.0$/,"")}</p>}
    {v.line&&<p className="lib-line">{v.line}</p>}
    {!!v.needs.length&&<div className="lib-needs"><h4>What you need</h4><ul>{v.needs.map((n,i)=><li key={i}><Line name={needIcon(n)} size={17}/>{n}</li>)}</ul></div>}
    {actions}
  </>;
  const words=<Instructions key={item?.id??row?.id} text={v.text} onCopy={save?undefined:onCopy} onEditing={onBusy} onSave={save&&(async text=>{
    if(v.kind!=="style")return save({text});
    // Send only what changed, so a small fix stays a small fix.
    const before=splitInstructions(page!.text,""),next=splitInstructions(text,"");
    if(!next.look)return save({workflow:next.workflow});
    await save({...(next.look!==before.look?{look:next.look}:{}),...(next.workflow!==before.workflow?{workflow:next.workflow}:{}),...((next.mix??"")!==(before.mix??"")?{mix:next.mix??""}:{})});
  })}/>;
  if(v.kind==="instruction")return <><div className="lib-summary lib-skill-page">{summary}</div>{words}</>;
  const tall=v.aspect==="portrait";
  const film=row?.film&&shelfUrl(row.film),still=row?.cover&&shelfUrl(row.cover);
  const change=editing&&onFilm&&<button className="lib-change-film" onClick={onFilm}>{item?.previewPath?"Change video":"Add a video"}</button>;
  const media=v.kind==="other"?<MaterialView item={item!}/>
    :v.kind==="graphic"?<div className="lib-show lib-clear">{item?<LiveGraphic key={item.id+page!.digest} id={item.id} playing/>:film&&<video key={film} src={film} autoPlay muted loop playsInline/>}</div>
    :film&&!failedFilm?<div className="library-stage"><video onError={()=>setFailedFilm(true)} key={film} src={film} poster={still} aria-label={v.name+" preview"} controls autoPlay playsInline onPlay={hush}/></div>
    :item?.previewPath&&!failedFilm?<div className="library-stage"><LocalFilm onFail={()=>setFailedFilm(true)} item={item} file={item.previewPath} aria-label={v.name+" preview"} controls autoPlay={!save} onPlay={hush}/>{change}</div>
    :<div className="library-stage">{item?<Cover item={failedFilm?{...item,previewPath:undefined}:item}/>:still&&<img src={still} alt=""/>}{change}</div>;
  const tabs=[["Scenes",v.scenes.length],["Sounds",v.sounds.length],["Instructions",1]].filter(t=>t[1]).map(t=>t[0] as string),active=v.kind==="style"&&tabs.includes(tab)?tab:v.kind==="style"?tabs[0]:"Instructions";
  return <>
    <div className={"library-style-detail"+(tall?" lib-vertical":"")}><div className="library-preview-column">{media}</div><div className="lib-summary">{summary}</div></div>
    {(v.kind==="style"||v.kind==="graphic"&&(v.text||save))&&<div className={"lib-parts"+(tall?" lib-vertical-parts":"")}>
      <div className="lib-tabs">{(v.kind==="style"?tabs:["Instructions"]).map(t=><button key={t} aria-pressed={active===t} onClick={()=>{setTab(t);onBusy(false);}}>{t}</button>)}</div>
      {active==="Instructions"?words:active==="Sounds"?<div>{v.sounds.map((s,i)=><div className="lib-sound lib-noted" key={i}>{s.wave}</div>)}</div>
        :<div className="lib-samples">{v.scenes.map((s,i)=><button className="lib-sample" key={s.id??i} onClick={()=>setShown(i)}><Cover still={s.still} film={s.film} item={s.item}/><span>{s.name}</span></button>)}</div>}
    </div>}
    {shown!==null&&v.scenes[shown]&&<SceneView scenes={v.scenes} at={shown} go={setShown} tall={tall} close={()=>setShown(null)} onBusy={onBusy}
      save={save&&(when=>save({scenes:[{id:v.scenes[shown].id,when}]}))}/>}
  </>;
}
const hush=()=>document.querySelectorAll<HTMLAudioElement>(".lib-wave audio").forEach(a=>a.pause());

function EditForm({view,save,close}:{view:View;save:(changes:object)=>Promise<void>;close:()=>void}) {
  const [name,setName]=useState(view.name),[line,setLine]=useState(view.line),[needs,setNeeds]=useState(view.needs),[adding,setAdding]=useState<HTMLElement|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  return <form className="lib-form" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setError("");
    const changes={...(name.trim()!==view.name?{name:name.trim()}:{}),...(line.trim()!==view.line?{description:line.trim()}:{}),...(needs.join("\n")!==view.needs.join("\n")?{needs}:{})};
    try{if(Object.keys(changes).length)await save(changes);close();}catch(e){setError(errorText(e));setBusy(false);}
  }}>
    <label>Name<input autoFocus onFocus={e=>e.currentTarget.select()} value={name} maxLength={60} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
    <label>Description<input value={line} maxLength={90} disabled={busy} onChange={e=>setLine(e.target.value)}/></label>
    {view.kind==="style"&&<div className="lib-form-needs"><span>What you need</span>
      <ul>{needs.map(n=><li key={n}><Line name={needIcon(n)} size={17}/><span>{n}</span><button type="button" disabled={busy} aria-label={"Take out "+n} title="Take out" onClick={()=>setNeeds(needs.filter(x=>x!==n))}><Line name="close" size={13}/></button></li>)}</ul>
      {NEEDS.some(([,n])=>!needs.includes(n))&&<button type="button" disabled={busy} aria-haspopup="menu" onClick={e=>setAdding(adding?null:e.currentTarget)}>＋ Add</button>}
      {adding&&<RowMenu anchor={adding} onClose={()=>setAdding(null)} rows={NEEDS.filter(([,n])=>!needs.includes(n)).map(([icon,n])=>[icon,n,()=>setNeeds([...needs,n])])}/>}
    </div>}
    {error&&<p role="alert">{error}</p>}
    <div className="lib-row"><button className="primary" disabled={busy||!name.trim()}>{busy?"Saving…":"Save"}</button><button type="button" disabled={busy} onClick={close}>Cancel</button></div>
  </form>;
}

/** One scene, large, with when to use it. Back, Next and the arrow keys walk through the rest. */
function SceneView({scenes,at,go,tall,close,save,onBusy}:{scenes:Scene[];at:number;go:(i:number)=>void;tall:boolean;close:()=>void;save?:(when:string)=>Promise<void>;onBusy:(on:boolean)=>void}) {
  const root=useRef<HTMLElement>(null),scene=scenes[at],[note,setNote]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[failed,setFailed]=useState(false);
  useDialogFocus(root,true,true);
  const edit=(v:string|null)=>{setNote(v);setError("");onBusy(v!==null);};
  const step=(by:number)=>{edit(null);setFailed(false);go((at+by+scenes.length)%scenes.length);};
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){e.stopPropagation();e.preventDefault();if(note!==null)edit(null);else close();}
      else if(note===null&&(e.key==="ArrowLeft"||e.key==="ArrowRight")){e.preventDefault();step(e.key==="ArrowLeft"?-1:1);}
    };
    document.addEventListener("keydown",key,true);
    return ()=>document.removeEventListener("keydown",key,true);
  });
  useEffect(()=>()=>onBusy(false),[]);
  return createPortal(<div className="lib-shade" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}>
    <section ref={root} tabIndex={-1} className={"lib-pop lib-scene"+(tall?" tall":"")} role="dialog" aria-modal="true" aria-label={scene.name}>
      <button className="lib-x" aria-label="Close" onClick={close}><Line name="close" size={15}/></button>
      <h3>{scene.name}</h3>
      <div className={"lib-show"+(scene.film&&!failed?"":" lib-clear")} key={at}>
        {scene.film&&!failed?<video src={scene.film} poster={scene.still} autoPlay muted loop playsInline onError={()=>setFailed(true)}/>:scene.item?<LiveGraphic id={scene.item.id} playing/>:scene.still&&<img src={scene.still} alt=""/>}
      </div>
      {note!==null?<form className="lib-note" onSubmit={async e=>{e.preventDefault();setBusy(true);setError("");try{if(note.trim()!==(scene.note??""))await save!(note.trim());edit(null);}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>
        <textarea autoFocus aria-label="When to use it" maxLength={240} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/>
        {error&&<p role="alert">{error}</p>}
        <div className="lib-row"><button className="primary" disabled={busy||!note.trim()}>Save</button><button type="button" disabled={busy} onClick={()=>edit(null)}>Cancel</button></div>
      </form>:(scene.note||save)&&<div className="lib-note"><div className="lib-words"><Prose text={scene.note??""}/></div>{save&&<button onClick={()=>edit(scene.note??"")}><Line name="pencil" size={15}/>Edit</button>}</div>}
      {scenes.length>1&&<div className="lib-row lib-steps"><button onClick={()=>step(-1)}>← Back</button><button onClick={()=>step(1)}>Next →</button></div>}
    </section>
  </div>,document.body);
}

/** A new skill starts as an empty page. */
export function NewSkill({close,onSaved,onBusy}:{close:()=>void;onSaved:(id:string)=>void;onBusy:(on:boolean)=>void}) {
  const [name,setName]=useState(""),[line,setLine]=useState(""),[text,setText]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{onBusy(true);return ()=>onBusy(false);},[]);
  return <form className="lib-new-skill" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setError("");
    try{const made=await window.nami.call("libraryEdit",{action:"save",kind:"skill",changes:{name:name.trim(),text,...(line.trim()?{description:line.trim()}:{})}});toast("Saved");onSaved(made.id);}
    catch(e){setError(errorText(e));setBusy(false);}
  }}>
    <h2>New skill</h2>
    <div className="lib-form"><label>Name<input autoFocus value={name} maxLength={60} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
      <label>Description<input value={line} maxLength={90} disabled={busy} onChange={e=>setLine(e.target.value)}/></label></div>
    <div className="lib-paper editing"><textarea aria-label="Instructions" spellCheck={false} placeholder="Write what your agent should do." value={text} disabled={busy} onChange={e=>setText(e.target.value)}/>
      <div className="lib-paper-bar"><button className="primary" disabled={busy||!name.trim()||!text.trim()}>{busy?"Saving…":"Save"}</button><button type="button" disabled={busy} onClick={close}>Cancel</button>{error&&<span role="alert">{error}</span>}</div></div>
  </form>;
}

export type SavedStyle = {name:string;version:string;digest:string;text:string;reason:string;scenes:{name:string;id:string}[]};

/** A project can still preview its own verified scenes without a connected Library. */
export function PinnedStylePage({page,retry}:{page:SavedStyle;retry:()=>void}) {
  const [selected,setSelected]=useState(0),[failed,setFailed]=useState(false);
  const scene=page.scenes[selected];
  const message=page.reason==="changed"?"The Library version differs from this video."
    :page.reason==="missing"?"This style isn’t in your Library.":page.reason==="offline"?"A Library folder is unavailable.":"Couldn’t load the Library preview.";
  const info=<div className="lib-summary"><h2>{page.name}</h2><p className="lib-version">On this video · Version {page.version.replace(/\.0$/,"")}</p>
    <p className="lib-line">{message}</p><button onClick={retry}>Retry</button></div>;
  return <>
    {scene?<div className="library-style-detail"><div className="library-preview-column">
      <div className="library-stage">{failed?<p role="alert">Scene unavailable</p>:<LiveGraphic key={scene.id} id={scene.id} pin={page.digest} playing onFail={()=>setFailed(true)}/>}</div>
      {page.scenes.length>1&&<div className="lib-tabs">{page.scenes.map((s,i)=><button key={s.id} aria-pressed={i===selected} onClick={()=>{setFailed(false);setSelected(i);}}>{s.name}</button>)}</div>}
    </div>{info}</div>:info}
    <Instructions text={page.text} onEditing={()=>{}}/>
  </>;
}

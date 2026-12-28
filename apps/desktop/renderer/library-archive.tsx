import React,{useEffect,useState} from "react";
import type {CommunityEntry} from "../../../packages/motion/community";
import type {Motion} from "../../../packages/project-core";
import {MotionPlayer} from "./motion-player";
type Entry=CommunityEntry&{selectionId:string};
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method 'nami:call': (?:Error: )?/,"");
/** Look inside a shared archive, then add it to a folder. */
export function ArchiveImport({back,onLibrary}:{back:React.ReactNode;onLibrary:()=>void}) {
 const [archivePath,setArchivePath]=useState('');
 const [selected,setSelected]=useState<Entry|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [motion,setMotion]=useState<Motion|null>(null),[playing,setPlaying]=useState(false),[time,setTime]=useState(1),[previewReady,setPreviewReady]=useState(false),[previewFailed,setPreviewFailed]=useState(false),[previewAttempt,setPreviewAttempt]=useState(0);
 const [file,setFile]=useState(''),[text,setText]=useState(''),[folder,setFolder]=useState(''),[root,setRoot]=useState<any>(null),[installed,setInstalled]=useState<any>(null),[done,setDone]=useState(false),[requestId,setRequestId]=useState('');
 useEffect(()=>{let live=true;setMotion(null);setPlaying(false);setTime(1);setPreviewReady(false);setPreviewFailed(false);setFile('');setText('');setDone(false);setInstalled(null);setError('');if(selected)window.nami.call('communityPreview',{id:selected.selectionId}).then(m=>{if(live)setMotion(m);}).catch(e=>{if(live)setError(errorText(e));});return()=>{live=false};},[selected]);
 useEffect(()=>{let live=true;if(selected&&root)window.nami.call('communityInstalled',{rootId:root.id,id:selected.id}).then(v=>{if(live)setInstalled(v)}).catch(e=>{if(live)setError(errorText(e))});return()=>{live=false};},[selected,root,done]);
 useEffect(()=>{if(!playing||!motion)return;const initial=time,start=performance.now();const timer=setInterval(()=>{const t=initial+(performance.now()-start)/1000;if(t>=motion.duration/1e6){setPlaying(false);setTime(motion.duration/1e6-1/30)}else setTime(t)},33);return()=>clearInterval(timer)},[playing,motion]);
 async function reviewArchive(browse=false){setError('');try{const entry=await window.nami.call('communityArchive',browse?{}:{path:archivePath});if(entry)setSelected(entry)}catch(e){setError(errorText(e))}}
 async function choose(){setError('');try{const r=await window.nami.call('libraryWriteFolder',{path:folder});if(r){setRoot(r);setFolder(r.path)}}catch(e){setError(errorText(e))}}
 async function read(path:string){setFile(path);setText('Loading…');try{const v=await window.nami.call('communityInspect',{id:selected!.selectionId,path});setText(v.text)}catch(e){setText(errorText(e))}}
 async function install(){if(!selected||!root)return;setBusy(true);setError('');const id=crypto.randomUUID();setRequestId(id);try{await window.nami.call('communityInstall',{id:selected.selectionId,rootId:root.id,expectedIndexDigest:installed?.digest??null,intent:'install',requestId:id});setDone(true)}catch(e){setError(errorText(e))}finally{setBusy(false);setRequestId('')}}
 const same=installed?.index?.community?.archiveHash===selected?.sha256;
 return <div className="library-body community-body">
 {!selected&&back}
 {error&&<div className="library-error" role="alert">{error}</div>}
 {!selected?<form className="community-archive-entry" onSubmit={e=>{e.preventDefault();void reviewArchive();}}><h3>Add an archive</h3><label className="community-search">File location<input autoFocus value={archivePath} onChange={e=>setArchivePath(e.target.value)} placeholder="Paste a .namicutpack file location"/></label><div className="library-browser-actions"><button type="submit" disabled={!archivePath.trim()}>Review archive</button><button type="button" onClick={()=>void reviewArchive(true)}>Browse…</button></div></form>:<>
 <div className="library-detail-heading"><div className="library-section-intro"><span className="library-kind">Collection</span><h3>{selected.name}</h3><p>{selected.description}</p></div><button disabled={busy} onClick={()=>setSelected(null)}>← Back</button></div>
 <div className="community-detail"><div className="library-preview-column">
 {motion?<><div className="library-stage"><MotionPlayer key={previewAttempt} motion={motion} playing={playing} time={time} rate={1} onStatus={s=>{setPreviewReady(s.kind==='ready');setPreviewFailed(s.kind==='error')}}/></div><div className="library-playback">{previewFailed&&<button onClick={()=>{setPlaying(false);setPreviewReady(false);setPreviewFailed(false);setPreviewAttempt(v=>v+1)}}>Retry preview</button>}<button disabled={!previewReady} onClick={()=>{if(time>=motion.duration/1e6-1/30)setTime(0);setPlaying(v=>!v)}}>{playing?'Pause':'Play'}</button><input type="range" aria-label="Preview time" min={0} max={motion.duration/1e6-1/30} step={1/30} value={time} onChange={e=>{setPlaying(false);setTime(Number(e.target.value))}}/><span>{time.toFixed(1)}s</span></div></>:<div className="community-reading-cover"><span aria-hidden="true">≡</span><h4>{selected.compatibility}</h4><p>Open a file below to explore this collection.</p></div>}
 <h4>Files · {selected.files.length}</h4><div className="library-file-list community-files">{selected.files.map(f=><button key={f.path} aria-pressed={file===f.path} onClick={()=>void read(f.path)}><span aria-hidden="true">·</span><span>{f.path}</span><small>{Math.ceil(f.bytes/1024)} KB</small></button>)}</div>{file&&<div className="community-file-text"><h4>{file.split('/').at(-1)}</h4><pre tabIndex={0}>{text}</pre></div>}
 </div><aside className="library-control-panel"><h4>About this collection</h4><dl className="community-metadata"><dt>Creator</dt><dd>{selected.author}</dd><dt>Version</dt><dd>{selected.version}</dd><dt>Licence</dt><dd>{selected.license}</dd><dt>Source</dt><dd>{selected.source}</dd></dl><p>{selected.compatibility}</p><h4>Requirements</h4>{selected.requirements.length?<ul>{selected.requirements.map((r,i)=><li key={i}>{r}</li>)}</ul>:<p>No external tools declared.</p>}
 <label className="community-search">Save to library<input value={folder} onChange={e=>{setFolder(e.target.value);setRoot(null)}} placeholder="Choose a folder" disabled={busy}/></label><button disabled={busy} onClick={()=>void choose()}>{root?'Change folder':'Choose folder…'}</button>
 {installed?.index&&<p>Installed: {installed.index.version}</p>}
 {done||same?<><p role="status">Added to My Library.</p><button className="library-add" onClick={onLibrary}>Open My Library</button></>:<button className="library-add" disabled={busy||!root||!installed} onClick={()=>void install()}>{busy?'Adding collection…':installed?.index?'Update to '+selected.version:'Add to My Library'}</button>}
 {busy&&<button onClick={()=>void window.nami.call('communityCancel',{requestId})}>Cancel</button>}
 </aside></div></>}
 </div>;
}

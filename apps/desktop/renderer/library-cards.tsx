import React, { useEffect, useRef, useState } from "react";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import { categories } from "../../../packages/motion/library-browse";
import type { ShelfRow, ShelfSound } from "../../../packages/motion/shelf";
import { DoneMark, LibraryIcon, Line, type LineName } from "./library-icons";
import { Cover, isAudio, mediaBytes, shelfUrl, useBlobMedia, useMedia } from "./library-visuals";
import { Menu } from "./materials-grid";

export function useFavorites(key:string) {
  const [saved,setSaved]=useState<string[]>(()=>{
    try {const list=JSON.parse(localStorage.getItem(key)||"[]");return Array.isArray(list)?list.filter(v=>typeof v==="string"):[];}
    catch {return [];}
  });
  const toggle=(id:string)=>{
    const next=saved.includes(id)?saved.filter(v=>v!==id):[...saved,id];
    localStorage.setItem(key,JSON.stringify(next));
    setSaved(next);
  };
  return {saved,toggle};
}
export const audioName=(name:string)=>name.replace(/\.(wav|mp3|m4a)$/i,"").replace(/[-_]+/g," ").replace(/^./,c=>c.toUpperCase());

/* ---- sound ---- */
const length=(seconds:number,of=seconds)=>of<10?seconds.toFixed(1)+"s":Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0");
/** One line: play, name, a small note, the shape of the sound, and its length. */
function SoundLine({name,note,src,bars,seconds=0,problem}:{name:string;note?:string;src?:string;bars:number[];seconds?:number;problem?:string}) {
  const audio=useRef<HTMLAudioElement>(null);
  const [known,setDuration]=useState(0),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[failed,setFailed]=useState(false);
  const duration=known||seconds;
  const play=()=>{const el=audio.current!;if(failed){setFailed(false);el.load();}el.play().catch(e=>{if(e?.name!=="AbortError")setFailed(true);});};
  return <>
    <audio ref={audio} src={src} onLoadedMetadata={e=>setDuration(e.currentTarget.duration)} preload={seconds?"none":"metadata"} onError={()=>{if(src)setFailed(true);}}
      onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} onPause={()=>setPlaying(false)}
      onPlay={e=>{document.querySelectorAll<HTMLMediaElement>(".lib-wave audio,.library-stage video").forEach(v=>{if(v!==e.currentTarget)v.pause();});setPlaying(true);}}/>
    <button aria-label={(playing?"Pause ":"Play ")+name} disabled={!src} onClick={()=>playing?audio.current?.pause():play()}>{playing?"Ⅱ":"▶"}</button>
    <strong className="lib-sound-name" title={name}>{name}{note&&<small>{note}</small>}</strong>
    <div className="lib-track">
      <svg viewBox="0 0 288 36" preserveAspectRatio="none" aria-hidden="true">{bars.map((v,i)=><rect key={i} x={i*3} y={18-v} width="2" height={v*2} fill={i*duration<time*bars.length?"var(--accent)":"currentColor"}/>)}</svg>
      <input type="range" aria-label={"Seek "+name} min={0} max={duration} value={time} step=".01" onChange={e=>{if(audio.current)audio.current.currentTime=Number(e.target.value);setTime(Number(e.target.value));}}/>
    </div>
    <span>{problem||failed?"Cannot play":length(time||duration,duration)}</span>
  </>;
}
export function ShelfWave({sound,name=sound.name}:{sound:ShelfSound;name?:string}) {
  return <div className="lib-wave"><SoundLine name={name} note={sound.note} src={shelfUrl(sound.sound)} seconds={sound.seconds} bars={sound.levels.map(v=>Math.max(1,v*.17))}/></div>;
}
export function LocalWave({rootId,path,name,note}:{rootId:string;path:string;name:string;note?:string}) {
  const {ref,url,problem}=useMedia({rootId,path}),src=useBlobMedia(url);
  const [bars,setBars]=useState<number[]>([]);
  useEffect(()=>{
    if(!url)return;
    let live=true;
    (async()=>{
      const samples=await new OfflineAudioContext(1,1,12000).decodeAudioData(mediaBytes(url).buffer),levels=new Array(96).fill(0);
      for(let channel=0;channel<samples.numberOfChannels;channel++)samples.getChannelData(channel).forEach((v,i,data)=>{
        const at=Math.floor(i*levels.length/data.length);levels[at]=Math.max(levels[at],Math.abs(v));
      });
      const peak=Math.max(.001,...levels);
      if(live)setBars(levels.map(v=>Math.max(1,v/peak*17)));
    })().catch(()=>{});
    return ()=>{live=false;};
  },[url]);
  return <div ref={ref} className="lib-wave"><SoundLine name={name} note={note} src={src} bars={bars} problem={problem}/></div>;
}

/* ---- the slot at the end of a card ---- */
export type MenuRow=[icon:LineName,label:string,run:()=>void];
export function MoreButton({name,rows}:{name:string;rows:MenuRow[]}) {
  const [anchor,setAnchor]=useState<HTMLElement|null>(null);
  return <>
    <button className={"lib-more"+(anchor?" on":"")} aria-label={"More for "+name} title="More" aria-haspopup="menu" aria-expanded={!!anchor} onClick={e=>setAnchor(anchor?null:e.currentTarget)}><Line name="more"/></button>
    {anchor&&<RowMenu anchor={anchor} rows={rows} onClose={()=>setAnchor(null)}/>}
  </>;
}
export const RowMenu=({anchor,rows,onClose}:{anchor:HTMLElement;rows:MenuRow[];onClose:()=>void})=>
  <Menu anchor={anchor} onClose={onClose}>{rows.map(([icon,label,run])=><button role="menuitem" key={label} onClick={run}><Line name={icon} size={16}/>{label}</button>)}</Menu>;

type Getting={getting:Record<string,{done:number}>;failed:{id:string;text:string}|null;cancel:(id:string)=>void};
/** Get it, how far it is, a newer version, or already here. */
export function GetMark({item,shelf,onGet}:{item:ShelfRow;shelf:Getting;onGet:(i:ShelfRow)=>void}) {
  const job=shelf.getting[item.id];
  if(job)return <button className="lib-get" aria-label={"Stop getting "+item.name} title="Stop" onClick={()=>shelf.cancel(item.id)}>
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeWidth="2.4"><circle cx="12" cy="12" r="9.5" stroke="var(--color-border)"/>
      <circle cx="12" cy="12" r="9.5" stroke="var(--accent)" pathLength={1} strokeDasharray="1" strokeDashoffset={1-Math.max(.04,job.done)} transform="rotate(-90 12 12)"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor"/></svg></button>;
  if(item.update)return <button className="lib-update" aria-label={"Update "+item.name} onClick={()=>onGet(item)}>Update</button>;
  if(item.installed)return <DoneMark/>;
  return <button className="lib-get" aria-label={"Get "+item.name} title="Get" onClick={()=>onGet(item)}><Line name="down"/></button>;
}

/* ---- cards ---- */
const formats:Record<string,string>={portrait:"9:16",square:"1:1"};
type Card={open:()=>void;onAdd?:()=>void;working:boolean;/** What sits in the slot at the end. */end?:React.ReactNode;failed?:string};
function Frame({id,name,line,kind,aspect,cover,sound,open,onAdd,working,end,failed}:Card&{id:string;name:string;line?:string;kind:"skill"|"sound"|"visual";aspect?:string;cover?:React.ReactNode;sound?:React.ReactNode}) {
  const problem=failed&&<p className="lib-failed" role="alert" title={failed}>{failed}</p>;
  if(kind==="sound")return <article className="lib-card lib-sound">{sound}{onAdd&&<button className="lib-add" disabled={working} onClick={onAdd} aria-label={"Add "+name}>＋ Add</button>}<div className="lib-end">{end}</div>{problem}</article>;
  return <article className={"lib-card"+(kind==="skill"?" lib-skill":"")}>
    <button className="lib-open" data-item={id} aria-label={name} onClick={open}>
      {cover}
      {aspect&&formats[aspect]&&<span className="lib-format">{formats[aspect]}</span>}
      <span className="lib-caption"><strong>{name}</strong>{line&&<span title={line}>{line}</span>}</span>
    </button>
    <div className="lib-end">{end}</div>{problem}
  </article>;
}
export function ShelfCard({item,...card}:Card&{item:ShelfRow}) {
  const sound=item.kind==="audio"||item.kind==="music"?item.sounds![0]:undefined,skill=item.kind==="instruction";
  return <Frame {...card} id={item.id} name={item.name} line={skill?item.description:item.category} kind={sound?"sound":skill?"skill":"visual"} aspect={item.kind==="style"?item.aspect:undefined}
    sound={sound&&<ShelfWave sound={{...sound,note:undefined}} name={item.name}/>}
    cover={skill?<span className="lib-glyph"><LibraryIcon name={item.id}/></span>:<Cover still={item.cover&&shelfUrl(item.cover)} film={item.film&&shelfUrl(item.film)} tile={item.tile}/>}/>;
}
const builtins:Record<string,string>={"first-cut":"Transcribe and clean up takes","story-direction":"Plan what viewers need to see","quality-review":"Check the finished edit"};
/** `row`: the same version on the community shelf, whose small films are ready to play. */
export function ItemCard({item,row,collection,...card}:Card&{item:LibraryItem;row?:ShelfRow;collection?:string}) {
  const skill=item.kind==="instruction",audio=isAudio(item),name=audio?audioName(item.name):item.name;
  const line=collection||(item.kind==="style"?categories.find(c=>item.tags.includes(c)):skill?item.rootId==="builtin"&&builtins[item.itemId]||item.description:"")||undefined;
  return <Frame {...card} id={item.id} name={name} line={line} kind={audio?"sound":skill?"skill":"visual"} aspect={item.kind==="style"?item.aspect:undefined}
    sound={audio&&<LocalWave rootId={item.rootId} path={item.path} name={name}/>}
    cover={skill?<span className="lib-glyph"><LibraryIcon name={item.itemId}/></span>:<Cover item={item} film={row?.film&&shelfUrl(row.film)} tile={row?.tile}/>}/>;
}

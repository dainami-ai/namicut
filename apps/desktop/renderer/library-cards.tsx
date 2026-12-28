import React, { useEffect, useRef, useState } from "react";
import type { LibraryItem } from "../../../packages/motion/catalogue";
import { audioFile, categories } from "../../../packages/motion/library-browse";
import { LibraryCover, previewBackdrop } from "./library-visuals";

const icons: Record<string,string> = {
  "first-cut":"M8 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M7 9l13 10M7 15L20 5",
  "story-direction":"M3 5h18v14H3zM9 9l6 3-6 3z",
  "quality-review":"M4 12l5 5L20 6",
  "graphic-design":"M4 4h7v7H4zM14 4h6v7h-6zM4 14h7v6H4zM14 14h6v6h-6z",
  "pack-author":"M3 17L16 4l4 4L7 21H3zM14 6l4 4",
  "learn-reference":"M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z",
  "source-material":"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  "motion-sound":"M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
  "screen-framing":"M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M8 8h8v8H8z",
  skill:"M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3",
  favorite:"M12 2l3 6.5 7 .9-5.1 5 1.3 7.1-6.2-3.4-6.2 3.4 1.3-7.1-5.1-5 7-.9z",
};
export function LibraryIcon({name,filled=false}:{name:string;filled?:boolean}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill={filled?"currentColor":"none"} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"><path d={icons[name] || icons.skill}/></svg>;
}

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
export function Favorite({id,name,book}:{id:string;name:string;book:ReturnType<typeof useFavorites>}) {
  const active=book.saved.includes(id);
  return <button className="lib-star" aria-pressed={active} aria-label={"Favorite "+name} title={active?"Remove from favorites":"Add to favorites"} onClick={()=>book.toggle(id)}>
    <LibraryIcon name="favorite" filled={active}/>
  </button>;
}

export const isAudio=audioFile;
export function audioName(name:string){
  return name.replace(/\.(wav|mp3|m4a)$/i,"").replace(/[-_]+/g," ").replace(/^./,c=>c.toUpperCase());
}

// Load connected media only as it enters the viewport. Keep large files on disk.
function useMedia(item:LibraryItem) {
  const ref=useRef<HTMLDivElement>(null);
  const [url,setUrl]=useState<string>(),[problem,setProblem]=useState("");
  useEffect(()=>{
    let live=true;
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting)return;
      observer.disconnect();
      window.nami.call("libraryGet",{rootId:item.rootId,path:item.path}).then(file=>{
        if(!live)return;
        if(file.media)setUrl(file.media);
        else setProblem(file.issue||"Preview unavailable");
      }).catch(()=>{if(live)setProblem("File unavailable");});
    });
    if(ref.current)observer.observe(ref.current);
    return ()=>{live=false;observer.disconnect();};
  },[item.id,item.path]);
  return {ref,url,problem};
}
// With a supplied still, defer fetching a movie or mounting a player until hover.
export function Poster({item,children}:{item:LibraryItem;children:React.ReactNode}){
  if(!item.posterPath)return <>{children}</>;
  return <PosterStill item={item}>{children}</PosterStill>;
}
function PosterStill({item,children}:{item:LibraryItem;children:React.ReactNode}){
  const {ref,url,problem}=useMedia({...item,path:item.posterPath!});
  const [active,setActive]=useState(false);
  useEffect(()=>{
    const button=ref.current?.closest("button");
    if(!button)return;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let timer:number|undefined;
    const start=()=>{clearTimeout(timer);if(!reduced.matches)timer=window.setTimeout(()=>setActive(true),140);};
    const stop=()=>{clearTimeout(timer);setActive(false);};
    button.addEventListener("mouseenter",start);
    button.addEventListener("mouseleave",stop);
    button.addEventListener("focus",start);
    button.addEventListener("blur",stop);
    reduced.addEventListener("change",stop);
    return ()=>{
      clearTimeout(timer);
      button.removeEventListener("mouseenter",start);
      button.removeEventListener("mouseleave",stop);
      button.removeEventListener("focus",start);
      button.removeEventListener("blur",stop);
      reduced.removeEventListener("change",stop);
    };
  },[]);
  return <div ref={ref} className="lib-poster">
    {active||problem?children:<div className="library-cover">{url&&<img src={url} alt=""/>}</div>}
  </div>;
}

function ImageCover({item}:{item:LibraryItem}){
  const {ref,url,problem}=useMedia(item);
  return <div ref={ref} className="library-cover" style={previewBackdrop}>{url?<img src={url} alt=""/>:problem}</div>;
}
// The renderer permits blob media. Do not expand its content policy for data URLs.
function mediaBytes(url:string) {
  return Uint8Array.from(atob(url.slice(url.indexOf(",")+1)),c=>c.charCodeAt(0));
}
function useBlobMedia(url?:string) {
  const [src,setSrc]=useState<string>();
  useEffect(()=>{
    if(!url)return;
    const next=URL.createObjectURL(new Blob([mediaBytes(url)],{type:url.slice(5,url.indexOf(";"))}));
    setSrc(next);
    return ()=>URL.revokeObjectURL(next);
  },[url]);
  return src;
}

/** The example is a rendered edit. It plays here only, never on the timeline. */
export function StyleFilm({item,cover=false,children}:{item:LibraryItem;cover?:boolean;children:React.ReactNode}){
  const {ref,url,problem}=useMedia({...item,path:item.previewPath!});
  const src=useBlobMedia(url);
  const still=useMedia({...item,path:item.posterPath||""});
  const [failed,setFailed]=useState(false);
  const video=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    const el=video.current,button=el?.closest("button");
    if(!src||!cover||!el||!button)return;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let timer:number|undefined;
    const stop=()=>{
      clearTimeout(timer);
      el.pause();
      if(el.readyState>=1)el.currentTime=Math.min(1,el.duration/2);
    };
    const start=()=>{
      clearTimeout(timer);
      if(!reduced.matches)timer=window.setTimeout(()=>void el.play().catch(()=>{}),180);
    };
    const focus=()=>{if(button.matches(":focus-visible"))start();};
    button.addEventListener("mouseenter",start);
    button.addEventListener("mouseleave",stop);
    button.addEventListener("focus",focus);
    button.addEventListener("blur",stop);
    reduced.addEventListener("change",stop);
    if(button.matches(":hover, :focus-visible"))start();
    return ()=>{
      clearTimeout(timer);
      el.pause();
      button.removeEventListener("mouseenter",start);
      button.removeEventListener("mouseleave",stop);
      button.removeEventListener("focus",focus);
      button.removeEventListener("blur",stop);
      reduced.removeEventListener("change",stop);
    };
  },[src,cover]);
  if(failed||problem)return <>{children}</>;
  return <div ref={ref} className={cover?"library-cover":"library-stage"}>
    {!cover&&item.posterPath&&<div ref={still.ref}/>}
    {src&&<video ref={video} poster={still.url} src={src} aria-label={item.name+" preview"} playsInline
      onPlay={()=>{if(!cover)document.querySelectorAll<HTMLAudioElement>(".lib-wave audio").forEach(a=>a.pause());}}
      muted={cover} loop={cover} controls={!cover} onError={()=>setFailed(true)}
      onLoadedMetadata={e=>{if(cover)e.currentTarget.currentTime=Math.min(1,e.currentTarget.duration/2);}}/>}
  </div>;
}
export function LocalMedia({url,video=false}:{url:string;video?:boolean}) {
  const src=useBlobMedia(url);
  return video?<video className="library-media" controls src={src}/>:<audio controls src={src}/>;
}
const length=(seconds:number,of=seconds)=>of<10?seconds.toFixed(1)+"s":Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0");
/** Play one sound and show its shape. */
export function WavePlayer({name,src,bars,seconds=0,problem}:{name:string;src?:string;bars:number[];seconds?:number;problem?:string}) {
  const audio=useRef<HTMLAudioElement>(null);
  const [known,setDuration]=useState(0),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[failed,setFailed]=useState(false);
  const duration=known||seconds;
  const play=()=>{const el=audio.current!;if(failed){setFailed(false);el.load();}el.play().catch(e=>{if(e?.name!=="AbortError")setFailed(true);});};
  return <>
    <audio ref={audio} src={src} onLoadedMetadata={e=>setDuration(e.currentTarget.duration)} preload={seconds?"none":"metadata"} onError={()=>setFailed(true)}
      onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} onPause={()=>setPlaying(false)}
      onPlay={e=>{document.querySelectorAll<HTMLMediaElement>(".lib-wave audio,.library-stage video").forEach(v=>{if(v!==e.currentTarget)v.pause();});setPlaying(true);}}/>
    {problem?<span>{problem}</span>:<>
      <button aria-label={(playing?"Pause ":"Play ")+name} disabled={!src} onClick={()=>playing?audio.current?.pause():play()}>{playing?"Ⅱ":"▶"}</button>
      <div className="lib-track">
        <svg viewBox="0 0 288 36" preserveAspectRatio="none" aria-hidden="true">{bars.map((v,i)=><rect key={i} x={i*3} y={18-v} width="2" height={v*2} fill={i*duration<time*bars.length?"var(--accent)":"currentColor"}/>)}</svg>
        <input type="range" aria-label={"Seek "+name} min={0} max={duration} value={time} step=".01" onChange={e=>{if(audio.current)audio.current.currentTime=Number(e.target.value);setTime(Number(e.target.value));}}/>
      </div>
      <span>{failed?"Cannot play":length(time||duration,duration)}</span>
    </>}
  </>;
}
export function Waveform({item}:{item:LibraryItem}) {
  const {ref,url,problem}=useMedia(item),src=useBlobMedia(url);
  const [bars,setBars]=useState<number[]>([]),[failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!url)return;
    let live=true;
    async function decode(){
      const samples=await new OfflineAudioContext(1,1,12000).decodeAudioData(mediaBytes(url!).buffer);
      const levels=new Array(96).fill(0);
      for(let channel=0;channel<samples.numberOfChannels;channel++){
        const data=samples.getChannelData(channel);
        for(let i=0;i<data.length;i++){
          const index=Math.floor(i*levels.length/data.length);
          levels[index]=Math.max(levels[index],Math.abs(data[i]));
        }
      }
      const peak=Math.max(.001,...levels);
      if(live)setBars(levels.map(v=>Math.max(1,v/peak*17)));
    }
    decode().catch(()=>{if(live)setFailed(true);});
    return ()=>{live=false;};
  },[url]);
  return <div ref={ref} className="lib-wave"><WavePlayer name={item.name} src={src} bars={bars} problem={problem||(failed?"Preview unavailable":undefined)}/></div>;
}

export function ItemCard({item,open,book,collection,onAdd,working,mark}:{mark?:React.ReactNode;onAdd?:()=>void;working?:boolean;collection?:string;item:LibraryItem;open:()=>void;book:ReturnType<typeof useFavorites>}){
  const skill=item.kind==="instruction",audio=isAudio(item);
  const builtins:Record<string,string>={"first-cut":"Transcribe and clean up takes","story-direction":"Plan what viewers need to see","quality-review":"Check the finished edit"};
  const needs=item.inputs?.filter(r=>r.required).map(r=>r.label).join(" · ");
  const display=collection||item.kind==="style"&&categories.find(c=>item.tags.includes(c))||needs||(item.rootId==="builtin"&&builtins[item.itemId])||(skill?item.description:"");
  return <article data-aspect={item.aspect} className={"lib-card"+(skill?" lib-skill":"")}>
    <button className="lib-open" data-item={item.id} onClick={open} aria-label={item.name}>
      {skill?<span className="lib-glyph"><LibraryIcon name={item.itemId}/></span>:
        audio?null:<Poster item={item}>{item.previewPath?<StyleFilm key={item.previewPath} item={item} cover><LibraryCover item={item}/></StyleFilm>:item.kind==="material"&&/\.(png|jpe?g|webp)$/i.test(item.path)?<ImageCover item={item}/>:<LibraryCover item={item}/>}</Poster>}
      {item.kind==="style"&&item.width&&item.height&&item.width*9!==item.height*16&&<span className="lib-format">{item.width===item.height?"1:1":item.width*16===item.height*9?"9:16":item.width+" × "+item.height}</span>}
      <span className="lib-caption"><strong>{audio?audioName(item.name):item.name}</strong>{display&&display!==item.name&&<span title={display}>{display}</span>}</span>
    </button>
    {audio&&<Waveform item={item}/>}
    {onAdd&&<button className="lib-add-media" disabled={working} onClick={onAdd} aria-label={"Add "+item.name}>＋ Add</button>}
    {mark||<Favorite id={item.id} name={item.name} book={book}/>}
  </article>;
}
